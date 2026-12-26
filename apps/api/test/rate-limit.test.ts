import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { clientSubject, createRateLimiter, type RateLimiter } from '../src/auth/rate-limit.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { key as masterKey } from './valid-env.ts'

const RULE = { name: 'test', max: 5, windowSeconds: 60 }

let database: TestDatabase
let authDb: Db
let superDb: Db
let limiter: RateLimiter

beforeAll(async () => {
  database = await createTestDatabase()
  authDb = createDb(database.authUrl)
  superDb = createDb(database.superuserUrl)
  limiter = createRateLimiter(authDb, masterKey)
})

afterAll(async () => {
  await Promise.all([authDb, superDb].map((handle) => handle?.$client.end()))
  await database?.drop()
})

test('50 attempts at once against a limit of 5 let exactly 5 through', async () => {
  const results = await Promise.all(Array.from({ length: 50 }, () => limiter.hit(RULE, '203.0.113.7')))
  expect(results.filter((result) => result.allowed)).toHaveLength(5)
  for (const { retryAfter } of results) {
    expect(retryAfter).toBeGreaterThan(0)
    expect(retryAfter).toBeLessThanOrEqual(RULE.windowSeconds)
  }
})

test('a refunded attempt does not count, and the window restarts when it has passed', async () => {
  for (let attempt = 0; attempt < 4; attempt++) await limiter.hit(RULE, 'refund')
  await limiter.refund(RULE, 'refund', (await limiter.hit(RULE, 'refund')).window)
  expect([(await limiter.hit(RULE, 'refund')).allowed, (await limiter.hit(RULE, 'refund')).allowed]).toEqual([
    true,
    false,
  ])
  await superDb.execute(sql`update auth.rate_limit set window_start = now() - interval '61 seconds'`)
  expect((await limiter.hit(RULE, 'refund')).allowed).toBe(true)
})

test('refunds never give more attempts than the limit', async () => {
  const { window } = await limiter.hit(RULE, 'refunds')
  for (let refund = 0; refund < 3; refund++) await limiter.refund(RULE, 'refunds', window)
  const results = []
  for (let attempt = 0; attempt < 6; attempt++) results.push((await limiter.hit(RULE, 'refunds')).allowed)
  expect(results).toEqual([true, true, true, true, true, false])
})

test('an attempt of a window that is over is not given back to the next window', async () => {
  const first = await limiter.hit(RULE, 'late refund')
  await superDb.execute(sql`update auth.rate_limit set window_start = window_start - interval '61 seconds'`)
  const attempts = []
  for (let attempt = 0; attempt < 5; attempt++) attempts.push(await limiter.hit(RULE, 'late refund'))
  const windows = new Set(attempts.map((attempt) => attempt.window))
  expect(windows.size).toBe(1)
  expect(windows).not.toContain(first.window)

  await limiter.refund(RULE, 'late refund', first.window)
  expect((await limiter.hit(RULE, 'late refund')).allowed).toBe(false)
})

test('a window that starts in the future is over, and the next one counts as usual', async () => {
  for (let attempt = 0; attempt < 6; attempt++) await limiter.hit(RULE, 'clock')
  await superDb.execute(sql`update auth.rate_limit set window_start = now() + interval '1 hour'`)
  const results = []
  for (let attempt = 0; attempt < 6; attempt++) results.push(await limiter.hit(RULE, 'clock'))
  expect(results.map((result) => result.allowed)).toEqual([true, true, true, true, true, false])
  for (const { retryAfter } of results) expect(retryAfter).toBeLessThanOrEqual(RULE.windowSeconds)
})

// An attempt that waited for another one began before the window that the other one opened. That is no wrong clock.
test('an attempt that began before the window opened counts in it', async () => {
  const subject = 'waiting'
  const waiting = createDb(database.authUrl, { maxConnections: 1 })
  try {
    // The transaction fixes the time at which its attempts begin.
    await waiting.transaction(async (tx) => {
      await tx.execute(sql`select now()`)
      const { window } = await limiter.hit(RULE, subject)
      const attempt = await createRateLimiter(tx as unknown as Db, masterKey).hit(RULE, subject)
      expect(attempt.window).toBe(window)
      expect(attempt.retryAfter).toBeLessThanOrEqual(RULE.windowSeconds)
    })
  } finally {
    await waiting.$client.end()
  }
})

test('an attempt does not lengthen the window, and each rule counts for itself', async () => {
  await limiter.hit(RULE, 'window')
  await superDb.execute(sql`update auth.rate_limit set window_start = now() - interval '50 seconds'`)
  expect((await limiter.hit(RULE, 'window')).retryAfter).toBeLessThanOrEqual(10)
  expect((await limiter.hit({ ...RULE, name: 'other' }, 'window')).retryAfter).toBeGreaterThan(50)
})

test('an attempt that a limit refuses does not count, so a refund makes room again', async () => {
  const taken = []
  for (let attempt = 0; attempt < 5; attempt++) taken.push(await limiter.hit(RULE, 'full'))
  for (let attempt = 0; attempt < 3; attempt++) expect((await limiter.hit(RULE, 'full')).allowed).toBe(false)
  await limiter.refund(RULE, 'full', taken[0]?.window ?? '')
  expect((await limiter.hit(RULE, 'full')).allowed).toBe(true)
  expect((await limiter.hit(RULE, 'full')).allowed).toBe(false)
})

/** Starts attempts that must all be let through. */
async function startAttempts(subject: string, count: number, on = limiter) {
  const attempts = []
  for (let index = 0; index < count; index++) {
    const attempt = await on.attempt(RULE, subject)
    if (!attempt.allowed) throw new Error('The attempt was refused')
    attempts.push(attempt)
  }
  return attempts
}

test('an attempt waits while those before it are under way, and is refused once they all failed', async () => {
  const [first, ...others] = await startAttempts('line', 5)
  let answered = 0
  const waiting = Array.from({ length: 3 }, async () => {
    const attempt = await limiter.attempt(RULE, 'line')
    answered += 1
    return attempt
  })
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(answered).toBe(0)
  await first?.refund()
  const next = await waiting[0]
  expect([next?.allowed, answered]).toEqual([true, 1])

  for (const attempt of others) expect(await attempt.fail()).toBe(false)
  if (next?.allowed) expect(await next.fail()).toBe(true)
  for (const refused of await Promise.all(waiting.slice(1))) {
    expect(refused).toEqual({ allowed: false, retryAfter: expect.any(Number) })
  }
})

test('an attempt waits for those of another server too', async () => {
  const [first] = await startAttempts('two servers', 5, createRateLimiter(authDb, masterKey))
  const waiting = limiter.attempt(RULE, 'two servers')
  await first?.refund()
  expect((await waiting).allowed).toBe(true)
})

test('an attempt ends once, and one of a window that is over ends nothing in the next', async () => {
  const [first, second] = await startAttempts('once', 5)
  await first?.fail()
  await first?.refund()
  await superDb.execute(sql`update auth.rate_limit set window_start = window_start - interval '61 seconds'`)
  const now = await startAttempts('once', 5)
  await second?.refund()
  for (const attempt of now) await attempt.fail()
  expect((await limiter.attempt(RULE, 'once')).allowed).toBe(false)
})

test('nobody waits for ever for an attempt that never ends', async () => {
  const impatient = createRateLimiter(authDb, masterKey, { longestWaitMs: 200 })
  await startAttempts('crashed', 5)
  expect(await impatient.attempt(RULE, 'crashed')).toEqual({ allowed: false, retryAfter: expect.any(Number) })
})

test('the table holds neither an address nor an email, and IPv6 clients are counted by their /64', async () => {
  await limiter.hit(RULE, 'ada@acme.test')
  await limiter.hit(RULE, clientSubject('203.0.113.9'))
  expect(JSON.stringify((await superDb.execute(sql`select key from auth.rate_limit`)).rows)).not.toMatch(
    /acme|203\.0\.113/,
  )
  expect(clientSubject('2001:db8:1:2:3:4:5:6')).toBe(clientSubject('2001:db8:1:2::1'))
  expect(clientSubject('2001:db8:1:3::1')).not.toBe(clientSubject('2001:db8:1:2::1'))
  expect(clientSubject('::ffff:203.0.113.9')).toBe('203.0.113.9')
})
