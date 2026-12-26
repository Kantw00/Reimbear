import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, inject, test, vi } from 'vitest'
import { startBackgroundWork } from '../src/background.ts'
import { type Config, loadConfig } from '../src/config.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { createOutbox, type Outbox, type OutboxWork } from '../src/jobs/outbox.ts'
import type { Queue } from '../src/jobs/queue.ts'
import { mailboxAt } from './support/mailpit.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { rawRows } from './support/rows.ts'
import { key, valid } from './valid-env.ts'

const FAST = { pollingIntervalSeconds: 0.5, retryDelaySeconds: 1, expireInSeconds: 2, superviseIntervalSeconds: 1 }
const USER = '0193b3a0-7c1e-7000-8000-0000000000aa'

// The mail server is shared with test files that run at the same time, so no address is used anywhere else.
const domain = `${randomUUID()}.example`
const link = 'https://reimbear.example/invitation#token'
const message = {
  to: `x@${domain}`,
  locale: 'fr',
  template: 'invitation',
  data: { companyName: 'Acme', inviterName: 'Ada', link },
} as const

const log = { error: vi.fn() }
const mailbox = mailboxAt(inject('mail').apiUrl)

let database: TestDatabase
let authDb: Db
let superDb: Db
let config: Config
let outbox: Outbox
let work: Awaited<ReturnType<typeof startBackgroundWork>>

const queueTo = (to: string) => authDb.transaction((tx) => outbox.queueEmail(tx, { ...message, to }))
const queueWork = (item: OutboxWork) => authDb.transaction((tx) => outbox.queueWork(tx, item))
const pendingRows = async () => (await rawRows(superDb, 'auth.outbox')).filter((row) => !row.dispatched_at).length

/** Stands for a queue, and keeps the ids of its jobs. */
const queueInto = (sent: string[]): Queue => ({
  send: async (_, { id }) => void sent.push(id),
  work: async () => {},
  stop: async () => {},
})

/** Makes an outbox whose jobs go to `sent` instead of a queue. */
async function connectedOutbox(sent: string[] = []): Promise<Outbox> {
  const made = createOutbox(authDb, key, log)
  await made.connect(queueInto(sent), { send: async () => {}, close: () => {} })
  return made
}

beforeAll(async () => {
  database = await createTestDatabase()
  authDb = createDb(database.authUrl)
  superDb = createDb(database.superuserUrl)
  config = loadConfig({
    ...valid,
    AUTH_DATABASE_URL: database.authUrl,
    JOBS_DATABASE_URL: database.jobsUrl,
    SMTP_URL: inject('mail').smtpUrl,
  })
})

afterAll(async () => {
  await work?.stop()
  await Promise.all([authDb, superDb].map((handle) => handle?.$client.end()))
  await database?.drop()
})

// Each test has its own outbox, because a handler stays with the outbox that it was given to.
beforeEach(async () => {
  await work?.stop()
  await superDb.execute(sql`delete from auth.outbox`)
  outbox = createOutbox(authDb, key, log)
  work = await startBackgroundWork({ config, outbox, log, queueOptions: FAST })
  // The first pass has started by itself. Once it has ended, only the test hands rows over.
  await outbox.dispatch()
  log.error.mockClear()
})

test('an email is written with the change, or not at all', async () => {
  const change = authDb.transaction(async (tx) => {
    await outbox.queueEmail(tx, message)
    throw new Error('the change is refused')
  })
  await expect(change).rejects.toThrow('the change is refused')
  expect(await rawRows(superDb, 'auth.outbox')).toEqual([])
})

test('a row left pending by a crash is sent by the next pass', async () => {
  const to = `later@${domain}`
  await work.stop()
  await queueTo(to) // committed, never dispatched: the process "stopped" here
  work = await startBackgroundWork({ config, outbox: createOutbox(authDb, key, log), log, queueOptions: FAST })
  await expect.poll(() => mailbox.count(to)).toBe(1)
})

test('a row sent twice makes one job', async () => {
  const to = `twice@${domain}`
  await queueTo(to)
  const [row] = await rawRows(superDb, 'auth.outbox')
  await Promise.all([outbox.dispatch(), outbox.dispatch()])
  await superDb.execute(sql`update auth.outbox set dispatched_at = null, next_attempt_at = now()`)
  expect(await outbox.dispatch()).toBe(1)
  await expect.poll(() => mailbox.count(to)).toBe(1)
  expect((await rawRows(superDb, 'pgboss.job')).filter((job) => job.id === row?.id)).toHaveLength(1)
})

test('what somebody waits for leaves before what waits already', async () => {
  await work.stop()
  const order: { id: string; priority: number | undefined }[] = []
  const busy = createOutbox(authDb, key, log)
  const queue: Queue = {
    ...queueInto([]),
    send: async (_, { id, priority }) => void order.push({ id, priority }),
  }
  await busy.connect(queue, { send: async () => {}, close: () => {} })
  busy.handle('password-forgot', async () => void order.push({ id: 'password-forgot', priority: undefined }))

  const link = 'https://reimbear.example/approvals'
  const notice = { ...message, template: 'expenses-submitted', data: { actorName: 'Ada', count: '12', link } } as const
  // More than one claim takes.
  for (let index = 0; index < 120; index++) await authDb.transaction((tx) => outbox.queueEmail(tx, notice))
  const waiting = new Set((await rawRows(superDb, 'auth.outbox')).map((row) => row.id))
  const awaited = [
    'invitation',
    'verify-email',
    'reset-password',
    'second-factor-changed',
    'alert-sso-changed',
  ] as const
  for (const template of awaited) await authDb.transaction((tx) => outbox.queueEmail(tx, { ...message, template }))
  await queueWork({ kind: 'password-forgot', email: message.to })

  expect(await busy.dispatch()).toBe(126)
  const first = order.slice(0, 6)
  expect(first.filter(({ id }) => waiting.has(id))).toEqual([])
  expect(first.at(-1)?.id).toBe('password-forgot')
  // The queue goes by it as well: the emails that it holds already wait too.
  expect(new Set(first.slice(0, 5).map(({ priority }) => priority))).toEqual(new Set([1]))
  expect(new Set(order.slice(6).map(({ priority }) => priority))).toEqual(new Set([0]))
})

test('two processes never take the same row', async () => {
  const sent: string[] = []
  const processes = await Promise.all([connectedOutbox(sent), connectedOutbox(sent)])
  await work.stop()
  await Promise.all(Array.from({ length: 20 }, (_, index) => queueTo(`shared${index}@${domain}`)))
  const marked = await Promise.all(processes.map((each) => each.dispatch()))
  expect(marked.reduce((sum, count) => sum + count)).toBe(20)
  expect(sent).toHaveLength(20)
  expect(new Set(sent).size).toBe(20)
})

test('a payload cannot be read in the database or in the queue', async () => {
  const to = `secret@${domain}`
  await queueTo(to)
  expect(await outbox.dispatch()).toBe(1)
  const rows = await rawRows(superDb, 'auth.outbox')
  const jobs = await rawRows(superDb, 'pgboss.job')
  expect(rows).toHaveLength(1)
  expect(jobs.filter((job) => job.id === rows[0]?.id)).toHaveLength(1)
  for (const stored of [rows, jobs]) {
    expect(JSON.stringify(stored)).not.toContain('secret@')
    expect(JSON.stringify(stored)).not.toContain('invitation#token')
  }
})

test('a payload that was copied to another row is not sent', async () => {
  outbox.handle('account-event', async () => {})
  await queueWork({ kind: 'account-event', userId: USER, action: 'password.changed' })
  await superDb.execute(sql`update auth.outbox set id = gen_random_uuid()`)
  expect(await outbox.dispatch()).toBe(0)
  expect(await pendingRows()).toBe(1)
})

test('work goes to its handler, and stays pending when the handler fails', async () => {
  const seen: OutboxWork[] = []
  outbox.handle('account-event', async (item) => void seen.push(item))
  outbox.handle('password-forgot', async () => Promise.reject(new Error('not now')))
  await authDb.transaction(async (tx) => {
    await outbox.queueWork(tx, { kind: 'account-event', userId: USER, action: 'password.changed' })
    await outbox.queueWork(tx, { kind: 'password-forgot', email: 'x@example.com' })
  })
  expect(await outbox.dispatch()).toBe(1)
  expect(seen).toEqual([{ kind: 'account-event', userId: USER, action: 'password.changed' }])
  expect(await pendingRows()).toBe(1)
  // It is not due yet, so the next pass leaves it alone.
  expect(await outbox.dispatch()).toBe(0)
  expect(await rawRows(superDb, 'auth.outbox')).toContainEqual(
    expect.objectContaining({ kind: 'password-forgot', attempts: 1 }),
  )
  expect(log.error).not.toHaveBeenCalled()
})

test('work waits for its handler, and everything waits for a connection', async () => {
  await queueTo(message.to)
  await queueWork({ kind: 'account-event', userId: USER, action: 'password.changed' })
  const alone = createOutbox(authDb, key, log)
  alone.handle('account-event', async () => {})
  expect(await alone.dispatch()).toBe(0)

  const sent: string[] = []
  expect(await (await connectedOutbox(sent)).dispatch()).toBe(1)
  expect(sent).toHaveLength(1)
  const waiting = (await rawRows(superDb, 'auth.outbox')).filter((row) => !row.dispatched_at)
  expect(waiting).toEqual([expect.objectContaining({ kind: 'account-event', attempts: 0 })])
})

test('a row that keeps failing is reported and kept', async () => {
  const failure = Object.assign(new Error('no answer about x@example.com'), { code: 'ETIMEDOUT' })
  outbox.handle('password-forgot', async () => Promise.reject(failure))
  await queueWork({ kind: 'password-forgot', email: 'x@example.com' })

  const waits: number[] = []
  for (const attempts of [0, 1, 6, 7, 8]) {
    await superDb.execute(sql`update auth.outbox set attempts = ${attempts}, next_attempt_at = now()`)
    await outbox.dispatch()
    waits.push(await secondsToWait())
  }
  expect(waits).toEqual([30, 60, 1920, 3600, 3600])
  expect(log.error).not.toHaveBeenCalled()

  await superDb.execute(sql`update auth.outbox set attempts = 9, next_attempt_at = now()`)
  expect(await outbox.dispatch()).toBe(0)
  const [row] = await rawRows(superDb, 'auth.outbox')
  expect(log.error.mock.calls).toEqual([
    [{ row: row?.id, kind: 'password-forgot', attempts: 10, code: 'ETIMEDOUT' }, expect.any(String)],
  ])
  expect(row).toMatchObject({ attempts: 10, dispatched_at: null })
  expect(await secondsToWait()).toBe(3600)
})

/** How long the one pending row waits for its next attempt, to the nearest ten seconds. */
async function secondsToWait(): Promise<number> {
  const { rows } = await superDb.execute<{ seconds: number }>(
    sql`select extract(epoch from next_attempt_at - now())::float8 as seconds from auth.outbox`,
  )
  return Math.round((rows[0]?.seconds ?? 0) / 10) * 10
}

test('what a handler queues leaves at once', async () => {
  const to = `during@${domain}`
  outbox.handle('password-forgot', async () => {
    await queueTo(to)
    outbox.dispatchSoon()
  })
  await queueWork({ kind: 'password-forgot', email: 'x@example.com' })
  outbox.dispatchSoon()
  await expect.poll(() => mailbox.count(to)).toBe(1)
})

test('passes of one process never overlap, and a failed one is only logged', async () => {
  let running = 0
  let most = 0
  outbox.handle('password-forgot', async () => {
    most = Math.max(most, ++running)
    await queueWork({ kind: 'account-event', userId: USER, action: 'password.reset' })
    for (let call = 0; call < 3; call++) outbox.dispatchSoon()
    running--
  })
  outbox.handle('account-event', async () => {
    most = Math.max(most, ++running)
    await authDb.execute(sql`select pg_sleep(0.05)`)
    running--
  })
  await queueWork({ kind: 'password-forgot', email: 'x@example.com' })
  await queueWork({ kind: 'password-forgot', email: 'y@example.com' })
  outbox.dispatchSoon()
  void outbox.dispatch()
  await expect.poll(async () => [(await rawRows(superDb, 'auth.outbox')).length, await pendingRows()]).toEqual([4, 0])
  expect(most).toBe(1)

  const closed = createDb(database.authUrl)
  await closed.$client.end()
  const broken = createOutbox(closed, key, log)
  await broken.connect(queueInto([]), { send: async () => {}, close: () => {} })
  broken.dispatchSoon()
  await expect.poll(() => log.error.mock.calls.length).toBe(1)
})

test('once disconnected it takes no row, and hands over again when it is connected again', async () => {
  await work.stop()
  await queueTo(message.to)
  expect(await outbox.dispatch()).toBe(0)
  outbox.dispatchSoon()
  await expect(outbox.disconnect()).resolves.toBeUndefined()
  expect(await rawRows(superDb, 'auth.outbox')).toEqual([expect.objectContaining({ attempts: 0, dispatched_at: null })])

  const sent: string[] = []
  await outbox.connect(queueInto(sent), { send: async () => {}, close: () => {} })
  expect(await outbox.dispatch()).toBe(1)
  expect(sent).toHaveLength(1)
})

test('disconnecting waits for the row in hand and leaves the rest of the pass', async () => {
  const started = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  let handled = 0
  outbox.handle('password-forgot', async () => {
    handled++
    started.resolve()
    await finish.promise
  })
  await queueWork({ kind: 'password-forgot', email: 'x@example.com' })
  await queueWork({ kind: 'password-forgot', email: 'y@example.com' })
  const pass = outbox.dispatch()
  await started.promise
  let disconnected = false
  const disconnecting = outbox.disconnect().then(() => {
    disconnected = true
  })
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(disconnected).toBe(false)
  finish.resolve()
  await disconnecting
  expect(await pass).toBe(1)
  expect(handled).toBe(1)
  expect(await pendingRows()).toBe(1)
})

/** Queues more work than one claim takes. */
const queueMoreThanOneClaim = () =>
  authDb.transaction(async (tx) => {
    for (let index = 0; index < 60; index++) {
      await outbox.queueWork(tx, { kind: 'password-forgot', email: `x${index}@example.com` })
    }
  })

test('a pass goes on until nothing is due, even when a whole claim fails', async () => {
  let calls = 0
  outbox.handle('password-forgot', async () => {
    if (++calls <= 50) throw new Error('not now')
  })
  await queueMoreThanOneClaim()
  expect(await outbox.dispatch()).toBe(10)
  // The rows that failed are not due yet, so none is tried twice.
  expect(calls).toBe(60)
  expect(await pendingRows()).toBe(50)
})

test('a pass takes no more rows once it is disconnected', async () => {
  let calls = 0
  outbox.handle('password-forgot', async () => {
    if (++calls === 50) void outbox.disconnect()
  })
  await queueMoreThanOneClaim()
  expect(await outbox.dispatch()).toBe(50)
  const left = (await rawRows(superDb, 'auth.outbox')).filter((row) => !row.dispatched_at)
  expect(left.map((row) => row.attempts)).toEqual(Array(10).fill(0))
})

test('neither a handler nor a query that never ends holds up the next pass', async () => {
  const limited = createOutbox(authDb, key, log, { timeLimitMs: 300 })
  const sent: string[] = []
  await limited.connect(queueInto(sent), { send: async () => {}, close: () => {} })
  limited.handle('password-forgot', () => new Promise(() => {}))
  await queueWork({ kind: 'password-forgot', email: 'x@example.com' })
  await queueTo(message.to)
  expect(await limited.dispatch()).toBe(1)
  expect(sent).toHaveLength(1)

  await queueTo(message.to)
  await superDb.transaction(async (tx) => {
    await tx.execute(sql`lock table auth.outbox in access exclusive mode`)
    await expect(limited.dispatch()).rejects.toMatchObject({ code: 'TIMED_OUT' })
  })
  // The query that was left waiting may take the row after all. It is then due again later, like any other.
  await expect
    .poll(async () => {
      await superDb.execute(sql`update auth.outbox set next_attempt_at = now() where kind = 'email'`)
      await limited.dispatch()
      return sent.length
    })
    .toBe(2)
})

test('the role of the queue cannot read the outbox', async () => {
  const jobsDb = createDb(database.jobsUrl)
  await expect(jobsDb.execute(sql`select * from auth.outbox`)).rejects.toMatchObject({ cause: { code: '42501' } })
  await jobsDb.$client.end()
})
