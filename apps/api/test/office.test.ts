import { randomUUID } from 'node:crypto'
import { request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import { eq } from 'drizzle-orm'
import type { LightMyRequestResponse } from 'fastify'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { sessionCookieName } from '../src/auth/cookies.ts'
import { hashPassword } from '../src/auth/passwords.ts'
import { base32Decode, hotp } from '../src/auth/totp.ts'
import { authUser } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import {
  emptyIdentity,
  queuedEmails,
  seedCompany,
  seedInvitation,
  seedMember,
  seedPerson,
  seedSession,
} from './support/identity.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { type Call, startTestServer } from './support/server.ts'
import { valid } from './valid-env.ts'

// An office is many people behind one address. What limits the guesses of an attacker must not count colleagues.

const PASSWORD = 'correct horse battery staple'
const WRONG = 'not the password'
const OFFICE = '203.0.113.10'
const PEOPLE = 12

type Person = Awaited<ReturnType<typeof seedPerson>>

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let call: Call
let company: { id: string }
let passwordHash: string
let colleagues: Person[]

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  passwordHash = await hashPassword(PASSWORD)
  server = await startTestServer(database, { background: true })
  call = server.call
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

beforeEach(async () => {
  await emptyIdentity(superDb)
  company = await seedCompany(superDb)
  colleagues = await everyone((index) => person(`colleague-${index}`))
})

const everyone = <T>(act: (index: number) => Promise<T>, count = PEOPLE): Promise<T[]> =>
  Promise.all(Array.from({ length: count }, (_, index) => act(index)))

async function person(name: string): Promise<Person> {
  const seeded = await seedPerson(superDb, { email: `${name}@office.test`, secondFactor: true })
  await superDb.update(authUser).set({ passwordHash }).where(eq(authUser.id, seeded.id))
  return seeded
}

const colleague = (index: number): Person => {
  const found = colleagues[index % colleagues.length]
  if (!found) throw new Error('There is no such colleague')
  return found
}

const signIn = (email: string, password: string, ip = OFFICE) =>
  call('POST', '/api/session/password', { body: { email, password }, ip })

const codeOf = ({ totpSecret }: Person) => hotp(totpSecret ?? Buffer.alloc(0), Math.floor(Date.now() / 30_000))

const count = (answers: LightMyRequestResponse[], status: number) =>
  answers.filter(({ statusCode }) => statusCode === status).length

function cookieOf(answer: LightMyRequestResponse): string {
  const name = sessionCookieName(new URL(valid.PUBLIC_URL))
  return `${name}=${answer.cookies.find((cookie) => cookie.name === name)?.value}`
}

test('twelve people sign in at the same moment from one address, and the next one after them', async () => {
  const opened = await everyone((index) => signIn(colleague(index).email, PASSWORD))
  expect(count(opened, 200)).toBe(PEOPLE)
  const completed = await everyone((index) => {
    const body = { code: codeOf(colleague(index)) }
    const cookie = cookieOf(opened[index] as LightMyRequestResponse)
    return call('POST', '/api/session/second-factor', { cookie, body, ip: OFFICE })
  })
  expect(count(completed, 200)).toBe(PEOPLE)
  expect((await signIn(colleague(0).email, PASSWORD)).statusCode).toBe(200)
})

test('one address makes 200 attempts in a minute, and is then told how long to wait', { timeout: 90_000 }, async () => {
  const answers = await everyone((index) => signIn(colleague(index).email, PASSWORD), 200)
  expect(count(answers, 200)).toBe(200)
  const refused = await signIn(colleague(0).email, PASSWORD)
  expect([refused.statusCode, refused.json()]).toEqual([429, { code: 'RATE_LIMITED', retryAfter: expect.any(Number) }])
  expect((await signIn(colleague(0).email, PASSWORD, '203.0.113.11')).statusCode).toBe(200)
})

test('twelve people set up their second factor at the same moment', async () => {
  const newcomers = await everyone((index) => seedPerson(superDb, { email: `newcomer-${index}@office.test` }))
  const cookies = await Promise.all(
    newcomers.map(async ({ id }) => (await seedSession(superDb, id, 'password')).cookie),
  )
  const send = (cookie: string, step: string, body?: object) =>
    call('POST', `/api/second-factor/${step}`, { cookie, ip: OFFICE, body })
  const started = await Promise.all(cookies.map((cookie) => send(cookie, 'setup')))
  expect(count(started, 200)).toBe(PEOPLE)
  const confirmed = await everyone((index) => {
    const totpSecret = base32Decode(started[index]?.json().secret)
    return send(cookies[index] ?? '', 'confirm', { code: codeOf({ totpSecret } as Person) })
  })
  expect(count(confirmed, 200)).toBe(PEOPLE)
})

test('twelve people accept their invitations at the same moment', async () => {
  const invited = await everyone(async (index) => {
    const email = `invited-${index}@office.test`
    return { email, token: (await seedInvitation(superDb, company.id, email, ['employee'])).token }
  })
  const accept = ({ email, token }: { email: string; token: string }) =>
    call('POST', '/api/invitations/accept', {
      ip: OFFICE,
      body: { companyId: company.id, token, email, name: 'New', password: PASSWORD },
    })
  expect(count(await Promise.all(invited.map(accept)), 200)).toBe(PEOPLE)
})

test('twelve people ask for a new password and choose it at the same moment', async () => {
  const asked = await everyone((index) =>
    call('POST', '/api/password/forgot', { body: { email: colleague(index).email }, ip: OFFICE }),
  )
  expect(count(asked, 200)).toBe(PEOPLE)
  const linksSent = async () => (await queuedEmails(superDb, 'reset-password')).map(({ data }) => data.link ?? '')
  // The answer does not wait for the links to be written.
  await expect.poll(linksSent).toHaveLength(PEOPLE)
  const links = await linksSent()
  const chosen = await Promise.all(
    links.map((link) => {
      const body = { token: link.split('#token=')[1], password: 'a new long password' }
      return call('POST', '/api/password/reset', { body, ip: OFFICE })
    }),
  )
  expect(count(chosen, 204)).toBe(PEOPLE)
})

test('of many guesses at once from one address, five are checked', async () => {
  const answers = await everyone((index) => signIn(colleague(index).email, WRONG), 40)
  expect([count(answers, 401), count(answers, 429)]).toEqual([5, 35])
  for (const answer of answers.filter(({ statusCode }) => statusCode === 429)) {
    expect(answer.json().retryAfter).toBeGreaterThan(0)
  }
})

/** Forty wrong passwords from one address, each for another account, by every way in which a password is asked for. */
async function guessesOverRoutes(): Promise<(() => Promise<LightMyRequestResponse>)[]> {
  const sessionOf = async (name: string) => {
    const { id } = await person(name)
    await seedMember(superDb, company.id, id, ['admin'])
    return (await seedSession(superDb, id, 'password+totp')).cookie
  }
  // No route is asked more often than its own limit allows, so what refuses is the limit over all of them.
  const routes = [
    { times: 5, path: '/api/session/password' },
    { times: 10, path: '/api/account/recovery-codes', body: { password: WRONG } },
    { times: 10, path: '/api/account/password', body: { currentPassword: WRONG, newPassword: 'a new long password' } },
    { times: 15, path: `/api/privacy/leavers/${randomUUID()}/export`, body: { password: WRONG } },
  ]
  const guesses = await Promise.all(
    routes.flatMap(({ times, path, body }, route) =>
      Array.from({ length: times }, async (_, index) => {
        const name = `guessed-${route}-${index}`
        const cookie = body && (await sessionOf(name))
        const typed = body ?? { email: (await person(name)).email, password: WRONG }
        const send = () =>
          call('POST', path, { body: typed, ip: OFFICE, ...(cookie && { cookie, company: company.id }) })
        return { place: index / times, send }
      }),
    ),
  )
  // The routes take turns, so that each one has its share of what is checked.
  return guesses.sort((a, b) => a.place - b.place).map(({ send }) => send)
}

test.each(['one by one', 'at once'])(
  'of wrong passwords from one address over several routes, %s, thirty are checked',
  { timeout: 60_000 },
  async (how) => {
    const guesses = await guessesOverRoutes()
    const answers: LightMyRequestResponse[] = []
    if (how === 'at once') answers.push(...(await Promise.all(guesses.map((send) => send()))))
    else for (const send of guesses) answers.push(await send())

    const checked = answers.filter((answer) => answer.json().code === 'INVALID_CREDENTIALS')
    const refused = answers.filter(({ statusCode }) => statusCode === 429)
    expect([checked.length, refused.length]).toEqual([30, 10])
    for (const answer of refused) {
      expect(answer.json()).toEqual({ code: 'RATE_LIMITED', retryAfter: expect.any(Number) })
      expect(answer.json().retryAfter).toBeGreaterThan(0)
    }
    // The right password of someone else at that address waits as well, and another address is not held up.
    expect((await signIn(colleague(0).email, PASSWORD)).statusCode).toBe(429)
    expect((await signIn(colleague(0).email, PASSWORD, '203.0.113.11')).statusCode).toBe(200)
  },
)

test('of many guesses at once at one account from as many addresses, ten are checked', async () => {
  const answers = await everyone((index) => signIn(colleague(0).email, WRONG, `198.18.0.${index}`), 40)
  expect([count(answers, 401), count(answers, 429)]).toEqual([10, 30])
})

test('of many wrong codes at once at one account, ten are checked', async () => {
  const { id } = colleague(0)
  const cookies = await everyone(async () => (await seedSession(superDb, id, 'password')).cookie, 30)
  const answers = await Promise.all(
    cookies.map((cookie, index) =>
      call('POST', '/api/session/second-factor', { cookie, body: { code: 'wrong' }, ip: `198.18.1.${index}` }),
    ),
  )
  expect([count(answers, 401), count(answers, 429)]).toEqual([10, 20])
})

test('the right password of an own account wins no guess back', async () => {
  const mallory = colleague(0)
  const answers = await everyone(
    (index) => (index % 2 === 0 ? signIn(mallory.email, PASSWORD) : signIn(colleague(index).email, WRONG)),
    40,
  )
  expect(count(answers, 401)).toBe(5)
  for (let round = 0; round < 3; round++) {
    expect((await signIn(mallory.email, PASSWORD)).statusCode).toBe(429)
    expect((await signIn(colleague(1).email, WRONG)).statusCode).toBe(429)
  }
})

test('a right password in between gives no guess back when the guesses come one by one', async () => {
  let checked = 0
  for (let round = 0; round < 8; round++) {
    if ((await signIn(colleague(1).email, WRONG)).statusCode === 401) checked += 1
    await signIn(colleague(0).email, PASSWORD)
  }
  expect(checked).toBe(5)
})

test('an attempt that the limit of an account refuses does not count for the address', async () => {
  const locked = colleague(0)
  await everyone((index) => signIn(locked.email, WRONG, `198.18.2.${index}`), 10)
  for (let attempt = 0; attempt < 6; attempt++) {
    expect((await signIn(locked.email, PASSWORD)).json()).toEqual({
      code: 'RATE_LIMITED',
      retryAfter: expect.any(Number),
    })
  }
  expect((await signIn(colleague(1).email, PASSWORD)).statusCode).toBe(200)
})

test('an attempt whose sender leaves before the answer counts, whatever the answer', async () => {
  let arrived = 0
  let left = 0
  const { promise: mayAnswer, resolve: answer } = Promise.withResolvers<void>()
  const listening = await startTestServer(database, {
    beforeReady: (app) =>
      app.post(
        '/probe/slow',
        { config: { access: 'public', rateLimit: { max: 2, windowSeconds: 60, counts: 'failures' } } },
        async (_request, reply) => {
          reply.raw.once('close', () => (left += 1))
          arrived += 1
          await mayAnswer
          return {}
        },
      ),
  })
  try {
    await listening.app.listen({ host: '127.0.0.1', port: 0 })
    const { port } = listening.app.server.address() as AddressInfo
    const headers = { origin: 'https://reimbear.example' }
    const send = () => {
      const sent = httpRequest({ port, host: '127.0.0.1', method: 'POST', path: '/probe/slow', headers })
      const status = new Promise<number | undefined>((resolve) => {
        sent.on('response', (response) => resolve(response.resume().statusCode))
        sent.on('error', () => resolve(undefined))
      })
      sent.end()
      return { status, leave: () => sent.destroy() }
    }
    const both = [send(), send()]
    await expect.poll(() => arrived).toBe(2)
    for (const { leave } of both) leave()
    await expect.poll(() => left).toBe(2)
    answer()
    expect(await send().status).toBe(429)
  } finally {
    answer()
    await listening.stop()
  }
})
