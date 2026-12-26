import { argon2Sync, randomBytes, randomUUID } from 'node:crypto'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { LightMyRequestResponse } from 'fastify'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { sessionCookieName } from '../src/auth/cookies.ts'
import { hashPassword } from '../src/auth/passwords.ts'
import { base32Decode, hotp } from '../src/auth/totp.ts'
import { authUser, emailToken, rateLimit, recoveryCode, session, totp } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import type { Deps } from '../src/deps.ts'
import type { Locale } from '../src/jobs/email.ts'
import { outboxRow } from '../src/jobs/outbox.ts'
import {
  queuedAccountEvents,
  queuedActions,
  queuedEmails,
  queuedTo,
  seedCompany,
  seedMember,
  seedPerson,
  seedProvider,
  seedSession,
} from './support/identity.ts'
import { untilWaiting } from './support/locks.ts'
import type { Mailbox } from './support/mailpit.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { rawRows } from './support/rows.ts'
import { type Call, committedRoutes, startTestServer } from './support/server.ts'
import { valid } from './valid-env.ts'

const PASSWORD = 'correct horse battery staple'
const WRONG = 'not the password'
const NEW_PASSWORD = 'a new long password'

type Person = Awaited<ReturnType<typeof seedPerson>>

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let deps: Deps
let call: Call
let mailbox: Mailbox
let passwordHash: string
let company: { id: string }
let sso: { providerId: string; companyId: string }
let otherSso: { providerId: string; companyId: string }
/** Has a password and a second factor. Every test has its own Ada. */
let ada: Person

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  passwordHash = await hashPassword(PASSWORD)
  company = await seedCompany(superDb)
  sso = { providerId: (await seedProvider(superDb, company.id)).id, companyId: company.id }
  const other = await seedCompany(superDb, { name: 'Bravo' })
  otherSso = { providerId: (await seedProvider(superDb, other.id)).id, companyId: other.id }
  server = await startTestServer(database, {
    env: { SIGNUPS: 'open' },
    background: true,
    beforeReady: (app) => app.get('/probe/member', { config: { access: 'member' } }, async () => ({})),
  })
  ;({ deps, call, mailbox } = server)
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

beforeEach(async () => {
  await superDb.delete(rateLimit)
  await superDb.delete(outboxRow)
  ada = await person('ada', { secondFactor: true })
})

/** Adds a person with the password `PASSWORD` and an address that no other test uses. */
async function person(
  name: string,
  options: { secondFactor?: boolean; verified?: boolean; locale?: Locale } = {},
): Promise<Person> {
  const seeded = await seedPerson(superDb, { email: newAddress(name), ...options })
  await superDb.update(authUser).set({ passwordHash }).where(eq(authUser.id, seeded.id))
  return seeded
}

/** The mail server is shared with other test files, and each has a domain of its own. */
const newAddress = (name: string) => `${name}-${randomUUID().slice(0, 8)}@sign-in.test`

const signIn = (email: string, password: string, ip?: string) =>
  call('POST', '/api/session/password', { body: { email, password }, ip })

const step = () => Math.floor(Date.now() / 30_000)

function codeFor({ totpSecret }: Person, offset = 0): string {
  if (!totpSecret) throw new Error('This person has no second factor')
  return hotp(totpSecret, step() + offset)
}

/** A code that none of the three steps that are accepted now gives. */
function wrongCode(someone: Person): string {
  const accepted = [-2, -1, 0, 1, 2].map((offset) => codeFor(someone, offset))
  const wrong = ['000000', '000001', '000002', '000003', '000004', '000005'].find((code) => !accepted.includes(code))
  return wrong ?? ''
}

const withCode = (pending: LightMyRequestResponse, code: string) =>
  call('POST', '/api/session/second-factor', { cookie: cookieOf(pending), body: { code } })

async function fullSession(someone: Person): Promise<LightMyRequestResponse> {
  const answer = await withCode(await signIn(someone.email, PASSWORD), codeFor(someone))
  expect(answer.statusCode).toBe(200)
  return answer
}

const SESSION_COOKIE = sessionCookieName(new URL(valid.PUBLIC_URL))

/** The `Cookie` header of the session that an answer opens. */
function cookieOf(answer: LightMyRequestResponse): string {
  const cookie = answer.cookies.find(({ name }) => name === SESSION_COOKIE)
  if (!cookie?.value) throw new Error(`The answer opens no session: ${answer.statusCode} ${answer.body}`)
  return `${cookie.name}=${cookie.value}`
}

const sessionStatus = async (cookie: string) => (await call('GET', '/api/session', { cookie })).statusCode

const result = (answer: LightMyRequestResponse) => [answer.statusCode, answer.body === '' ? '' : answer.json()]

/** The token of the link in the newest email for an address, once an email about `path` has arrived. */
async function tokenOfLink(email: string, path: string): Promise<string> {
  const link = new RegExp(`^https://reimbear\\.example${path}#token=([\\w-]{43})$`, 'm')
  const newest = async () => ((await mailbox.count(email)) > 0 ? await mailbox.latestTextFor(email) : '')
  await expect.poll(newest).toMatch(link)
  return link.exec(await newest())?.[1] ?? ''
}
const tokenFromEmail = (email: string) => tokenOfLink(email, '/email/verify')
const resetTokenFromEmail = (email: string) => tokenOfLink(email, '/password/reset')

async function resetToken(email: string): Promise<string> {
  expect(result(await call('POST', '/api/password/forgot', { body: { email } }))).toEqual([200, { ok: true }])
  return resetTokenFromEmail(email)
}

const reset = (token: string, password: string) => call('POST', '/api/password/reset', { body: { token, password } })
const verify = (token: string, password: string) => call('POST', '/api/email/verify', { body: { token, password } })
const signUp = (email: string, input: object = {}, ip?: string) =>
  call('POST', '/api/sign-up', { body: { name: 'Nora', email, password: PASSWORD, locale: 'en', ...input }, ip })

const emailTokensOf = async (userId: string) =>
  (await superDb.select().from(emailToken).where(eq(emailToken.userId, userId))).length

/** Starts the enrolment of a second factor, and returns its secret. */
async function setUp(cookie: string): Promise<Buffer> {
  const answer = await call('POST', '/api/second-factor/setup', { cookie })
  expect(answer.statusCode).toBe(200)
  return base32Decode(answer.json().secret)
}

const confirm = (cookie: string, secret: Buffer) =>
  call('POST', '/api/second-factor/confirm', { cookie, body: { code: hotp(secret, step()) } })

/** Runs requests while the row of a person is locked, and lets them go on together once they all wait for it. */
async function whileLocked(
  userId: string,
  requests: () => Promise<LightMyRequestResponse>[],
  before: (tx: Parameters<Parameters<Db['transaction']>[0]>[0]) => Promise<unknown> = async () => {},
): Promise<LightMyRequestResponse[]> {
  let running: Promise<LightMyRequestResponse>[] = []
  await superDb.transaction(async (tx) => {
    await tx.select().from(authUser).where(eq(authUser.id, userId)).for('update')
    running = requests()
    await untilWaiting(superDb, running.length)
    await before(tx)
  })
  return Promise.all(running)
}

const statuses = (answers: LightMyRequestResponse[]) => answers.map((answer) => answer.statusCode).sort()

// ---------------------------------------------------------------------------------------------------------------------
// The password step and the session
// ---------------------------------------------------------------------------------------------------------------------

test('a password account must set up a second factor before company data', async () => {
  const newcomer = await person('newcomer')
  await seedMember(superDb, company.id, newcomer.id, ['employee'])
  const pending = await signIn(newcomer.email, PASSWORD)
  expect(result(pending)).toEqual([200, { next: 'second-factor-setup' }])
  const probe = (cookie: string) => call('GET', '/probe/member', { cookie, company: company.id })
  expect(result(await probe(cookieOf(pending)))).toEqual([403, { code: 'SECOND_FACTOR_SETUP_REQUIRED' }])
  const enrolled = await confirm(cookieOf(pending), await setUp(cookieOf(pending)))
  expect((await probe(cookieOf(enrolled))).statusCode).toBe(200)
})

test('the session tells who signed in and what is still missing', async () => {
  const pending = await signIn(` ${ada.email.toUpperCase()} `, PASSWORD)
  expect(result(pending)).toEqual([200, { next: 'second-factor' }])
  const user = { id: ada.id, name: 'Someone', email: ada.email, locale: 'en' }
  const read = async (cookie: string) => (await call('GET', '/api/session', { cookie })).json()
  expect(await read(cookieOf(pending))).toEqual({ user, method: 'password', next: 'second-factor', ssoCompanyId: null })
  const full = await withCode(pending, codeFor(ada))
  expect(result(full)).toEqual([200, { next: null }])
  expect(await read(cookieOf(full))).toEqual({ user, method: 'password+totp', next: null, ssoCompanyId: null })
  expect(await sessionStatus(cookieOf(pending))).toBe(401)
  const provided = await seedSession(superDb, ada.id, 'saml', { sso })
  expect(await read(provided.cookie)).toEqual({ user, method: 'saml', next: null, ssoCompanyId: company.id })
})

test('unknown and known addresses get the same answer', async () => {
  const ssoOnly = await seedPerson(superDb, { email: newAddress('sso-only') })
  const failed = async (email: string) => {
    const answer = await signIn(email, WRONG, '203.0.113.70')
    return [answer.statusCode, answer.json(), answer.headers['set-cookie']]
  }
  expect(await failed(ada.email)).toEqual([401, { code: 'INVALID_CREDENTIALS' }, undefined])
  expect(await failed(newAddress('nobody'))).toEqual(await failed(ada.email))
  expect(await failed(ssoOnly.email)).toEqual(await failed(ada.email))
})

test('text that is no address is answered like an unknown one', async () => {
  expect(result(await signIn('nobody', PASSWORD))).toEqual([401, { code: 'INVALID_CREDENTIALS' }])
})

test('the sixth failure in a minute is refused', async () => {
  for (let attempt = 0; attempt < 5; attempt++) await signIn(ada.email, WRONG, '203.0.113.71')
  const sixth = await signIn(ada.email, PASSWORD, '203.0.113.71')
  expect([sixth.statusCode, sixth.json().code]).toEqual([429, 'RATE_LIMITED'])
})

test('ten failures lock the account for a while, from wherever they come, and are reported', async () => {
  const from = (index: number) => `203.0.113.${100 + index}`
  for (let attempt = 0; attempt < 9; attempt++) await signIn(ada.email, WRONG, from(attempt))
  // A success in between counts for nothing.
  expect((await signIn(ada.email, PASSWORD, from(9))).statusCode).toBe(200)
  expect(await queuedActions(superDb, ada.id)).toEqual([])
  await signIn(ada.email, WRONG, from(10))
  expect((await signIn(ada.email, PASSWORD, from(11))).json().code).toBe('RATE_LIMITED')
  expect((await signIn(ada.email, WRONG, from(12))).json().code).toBe('RATE_LIMITED')
  expect(await queuedActions(superDb, ada.id)).toEqual(['sign-in.repeated-failures'])
})

test('an unknown address is locked like a known one', async () => {
  const unknown = newAddress('nobody')
  for (let attempt = 0; attempt < 10; attempt++) await signIn(unknown, WRONG, `203.0.113.${120 + attempt}`)
  expect((await signIn(unknown, WRONG, '203.0.113.130')).json().code).toBe('RATE_LIMITED')
  expect(await superDb.select().from(outboxRow).where(eq(outboxRow.kind, 'account-event'))).toEqual([])
})

test('an unverified address is refused like a wrong password, and its mailbox gets a link', async () => {
  const unverified = await person('unverified', { verified: false })
  const refused = async (password: string) => {
    const answer = await signIn(unverified.email, password)
    return [...result(answer), answer.headers['set-cookie']]
  }
  expect(await refused(WRONG)).toEqual([401, { code: 'INVALID_CREDENTIALS' }, undefined])
  await deps.outbox.dispatch()
  expect(await queuedTo(superDb, 'verify-email')).toEqual([])
  expect(await refused(PASSWORD)).toEqual([401, { code: 'INVALID_CREDENTIALS' }, undefined])
  expect(await superDb.select().from(session).where(eq(session.userId, unverified.id))).toEqual([])
  expect((await verify(await tokenFromEmail(unverified.email), PASSWORD)).statusCode).toBe(204)
  expect((await signIn(unverified.email, PASSWORD)).statusCode).toBe(200)
})

test('a password stored with less work is hashed again at the next sign-in', async () => {
  const nonce = randomBytes(16)
  const cost = { memory: 19_456, passes: 2, parallelism: 1, tagLength: 32 }
  const tag = argon2Sync('argon2id', { message: PASSWORD, nonce, ...cost })
  const [salt, hash] = [nonce, tag].map((bytes) => bytes.toString('base64').replaceAll('=', ''))
  const stored = async () => {
    const [row] = await superDb.select().from(authUser).where(eq(authUser.id, ada.id))
    return row?.passwordHash
  }
  await superDb
    .update(authUser)
    .set({ passwordHash: `$argon2id$v=19$m=19456,t=2,p=1$${salt}$${hash}` })
    .where(eq(authUser.id, ada.id))
  expect((await signIn(ada.email, PASSWORD)).statusCode).toBe(200)
  const rehashed = await stored()
  expect(rehashed).toMatch(/^\$argon2id\$v=19\$m=32768,t=3,p=1\$/)
  expect((await signIn(ada.email, PASSWORD)).statusCode).toBe(200)
  expect(await stored()).toBe(rehashed)
})

test('a sign-in with a password that is replaced at the same moment opens no session', async () => {
  const newHash = await hashPassword(NEW_PASSWORD)
  const [answer] = await whileLocked(
    ada.id,
    () => [signIn(ada.email, PASSWORD)],
    (tx) => tx.update(authUser).set({ passwordHash: newHash }).where(eq(authUser.id, ada.id)),
  )
  expect(answer && result(answer)).toEqual([401, { code: 'INVALID_CREDENTIALS' }])
  expect(await superDb.select().from(session).where(eq(session.userId, ada.id))).toEqual([])
})

test('signing out ends the session and clears the cookie', async () => {
  const [mine, other] = [await signIn(ada.email, PASSWORD), await signIn(ada.email, PASSWORD)]
  const answer = await call('POST', '/api/session/sign-out', { cookie: cookieOf(mine) })
  expect([answer.statusCode, answer.headers['set-cookie']]).toEqual([204, expect.stringContaining('Max-Age=0')])
  expect([await sessionStatus(cookieOf(mine)), await sessionStatus(cookieOf(other))]).toEqual([401, 200])
})

test('signing out everywhere ends every session', async () => {
  const provided = await seedSession(superDb, ada.id, 'saml', { sso })
  const [pending, full] = [await signIn(ada.email, PASSWORD), await fullSession(ada)]
  const answer = await call('POST', '/api/session/sign-out-everywhere', { cookie: cookieOf(full) })
  expect([answer.statusCode, answer.headers['set-cookie']]).toEqual([204, expect.stringContaining('Max-Age=0')])
  for (const cookie of [provided.cookie, cookieOf(pending), cookieOf(full)])
    expect(await sessionStatus(cookie)).toBe(401)
})

test('signing out everywhere from an SSO session ends the sessions of that company only', async () => {
  const provided = await seedSession(superDb, ada.id, 'saml', { sso })
  const elsewhere = await seedSession(superDb, ada.id, 'saml', { sso: otherSso })
  const password = await fullSession(ada)
  expect((await call('POST', '/api/session/sign-out-everywhere', { cookie: provided.cookie })).statusCode).toBe(204)
  expect(await sessionStatus(provided.cookie)).toBe(401)
  expect([await sessionStatus(cookieOf(password)), await sessionStatus(elsewhere.cookie)]).toEqual([200, 200])
})

// ---------------------------------------------------------------------------------------------------------------------
// The second factor
// ---------------------------------------------------------------------------------------------------------------------

test('a code and a recovery code each work once', async () => {
  const [code, recovery] = [codeFor(ada), ada.recoveryCodes[0] ?? '']
  const signInWith = async (path: string, value: string) =>
    (await call('POST', path, { cookie: cookieOf(await signIn(ada.email, PASSWORD)), body: { code: value } }))
      .statusCode
  const [withTotp, withRecovery] = ['/api/session/second-factor', '/api/session/recovery-code']
  expect([await signInWith(withTotp, code), await signInWith(withTotp, code)]).toEqual([200, 401])
  expect([await signInWith(withRecovery, recovery), await signInWith(withRecovery, recovery)]).toEqual([200, 401])
})

test('a recovery code opens a session that says so, however it is typed', async () => {
  const typed = ada.recoveryCodes[1]?.toLowerCase().replaceAll('-', ' ')
  const cookie = cookieOf(await signIn(ada.email, PASSWORD))
  const answer = await call('POST', '/api/session/recovery-code', { cookie, body: { code: typed } })
  expect(result(answer)).toEqual([200, { next: null }])
  const opened = (await call('GET', '/api/session', { cookie: cookieOf(answer) })).json()
  expect([opened.method, opened.next]).toEqual(['password+recovery', null])
})

test('one code sent twice at the same moment opens one session', async () => {
  const [first, second] = [await signIn(ada.email, PASSWORD), await signIn(ada.email, PASSWORD)]
  const code = codeFor(ada, +1)
  const answers = await Promise.all([first, second].map((pending) => withCode(pending, code)))
  expect(statuses(answers)).toEqual([200, 401])
})

test('two recovery codes sent at the same moment in one session open one session', async () => {
  const cookie = cookieOf(await signIn(ada.email, PASSWORD))
  const [first, second] = ada.recoveryCodes
  const answers = await Promise.all(
    [first, second].map((code) => call('POST', '/api/session/recovery-code', { cookie, body: { code } })),
  )
  expect(statuses(answers)).toEqual([200, 401])
  // The code that opened nothing is not lost.
  const used = await superDb.select().from(recoveryCode).where(eq(recoveryCode.userId, ada.id))
  expect(used.filter((row) => row.usedAt !== null)).toHaveLength(1)
})

test('a session opened before enrolment is revoked by it and reaches nothing', async () => {
  const newcomer = await person('newcomer')
  const [stale, mine] = [await signIn(newcomer.email, PASSWORD), await signIn(newcomer.email, PASSWORD)]
  const { uri, secret } = (await call('POST', '/api/second-factor/setup', { cookie: cookieOf(mine) })).json()
  expect(uri).toContain(`otpauth://totp/Reimbear:${encodeURIComponent(newcomer.email)}?secret=${secret}&`)
  const confirmed = await confirm(cookieOf(mine), base32Decode(secret))
  expect(confirmed.statusCode).toBe(200)
  expect(new Set(confirmed.json().recoveryCodes).size).toBe(10)
  expect([await sessionStatus(cookieOf(stale)), await sessionStatus(cookieOf(mine))]).toEqual([401, 401])
  expect((await call('GET', '/api/session', { cookie: cookieOf(confirmed) })).json().method).toBe('password+totp')
  const again = cookieOf(await signIn(newcomer.email, PASSWORD))
  const refused = [409, { code: 'SECOND_FACTOR_ALREADY_SET' }]
  expect(result(await call('POST', '/api/second-factor/setup', { cookie: again }))).toEqual(refused)
  expect(result(await confirm(again, base32Decode(secret)))).toEqual(refused)
  expect(committedRoutes('open').filter((line) => /disable|trust/.test(line))).toEqual([])
})

test('enrolment is told to the person, stores no code in clear, and uses up its code', async () => {
  const newcomer = await person('newcomer', { locale: 'fr' })
  const cookie = cookieOf(await signIn(newcomer.email, PASSWORD))
  const secret = await setUp(cookie)
  const { recoveryCodes } = (await confirm(cookie, secret)).json()
  expect(await queuedActions(superDb, newcomer.id)).toEqual(['second-factor.enrolled'])
  expect(await queuedEmails(superDb, 'second-factor-changed')).toEqual([
    { to: newcomer.email, locale: 'fr', template: 'second-factor-changed', data: {} },
  ])
  const stored = JSON.stringify([await rawRows(superDb, 'auth.recovery_code'), await rawRows(superDb, 'auth.totp')])
  expect(stored).not.toContain(recoveryCodes[0])
  expect(stored).not.toContain(secret.toString('base64'))
  expect((await withCode(await signIn(newcomer.email, PASSWORD), hotp(secret, step() - 1))).statusCode).toBe(401)
  const pending = cookieOf(await signIn(newcomer.email, PASSWORD))
  const recovered = await call('POST', '/api/session/recovery-code', {
    cookie: pending,
    body: { code: recoveryCodes[9] },
  })
  expect(recovered.statusCode).toBe(200)
})

test('the email about the second factor arrives', async () => {
  const newcomer = await person('newcomer')
  const cookie = cookieOf(await signIn(newcomer.email, PASSWORD))
  await confirm(cookie, await setUp(cookie))
  await expect.poll(() => mailbox.subjectsFor(newcomer.email)).toEqual(['Your Reimbear second factor was changed'])
})

test('a wrong code enrols nothing', async () => {
  const newcomer = await person('newcomer')
  const cookie = cookieOf(await signIn(newcomer.email, PASSWORD))
  const early = await call('POST', '/api/second-factor/confirm', { cookie, body: { code: '000000' } })
  expect(result(early)).toEqual([401, { code: 'INVALID_CODE' }])
  const totpSecret = await setUp(cookie)
  const code = wrongCode({ ...newcomer, totpSecret })
  const answer = await call('POST', '/api/second-factor/confirm', { cookie, body: { code } })
  expect(result(answer)).toEqual([401, { code: 'INVALID_CODE' }])
  expect((await call('GET', '/api/session', { cookie })).json().next).toBe('second-factor-setup')
})

test('an enrolment that another session starts over while it is confirmed is refused', async () => {
  const newcomer = await person('newcomer')
  const [mine, other] = [await signIn(newcomer.email, PASSWORD), await signIn(newcomer.email, PASSWORD)]
  const secret = await setUp(cookieOf(mine))
  const [answer] = await whileLocked(
    newcomer.id,
    () => [confirm(cookieOf(mine), secret)],
    () => setUp(cookieOf(other)),
  )
  expect(answer && result(answer)).toEqual([401, { code: 'INVALID_CODE' }])
  const [stored] = await superDb.select().from(totp).where(eq(totp.userId, newcomer.id))
  expect(stored?.confirmedAt).toBeNull()
  expect([await sessionStatus(cookieOf(mine)), await sessionStatus(cookieOf(other))]).toEqual([200, 200])
})

test('only a session that owes its second factor can take that step', async () => {
  const [provided, full] = [await seedSession(superDb, ada.id, 'saml', { sso }), await fullSession(ada)]
  const paths = ['session/second-factor', 'session/recovery-code', 'second-factor/setup', 'second-factor/confirm']
  for (const cookie of [provided.cookie, cookieOf(full)]) {
    for (const path of paths) {
      const answer = await call('POST', `/api/${path}`, { cookie, body: { code: codeFor(ada, +1) } })
      expect(answer.json()).toEqual({ code: 'PASSWORD_SESSION_REQUIRED' })
    }
  }
  expect((await call('GET', '/api/session', { cookie: provided.cookie })).json().method).toBe('saml')
})

test.each(['second-factor', 'recovery-code'])('five wrong codes at %s end the session, reported once', async (path) => {
  const cookie = cookieOf(await signIn(ada.email, PASSWORD))
  const send = (code: string) => call('POST', `/api/session/${path}`, { cookie, body: { code } })
  for (let attempt = 0; attempt < 5; attempt++) {
    expect(result(await send(wrongCode(ada)))).toEqual([401, { code: 'INVALID_CODE' }])
  }
  const right = path === 'second-factor' ? codeFor(ada) : (ada.recoveryCodes[0] ?? '')
  expect(result(await send(right))).toEqual([401, { code: 'UNAUTHENTICATED' }])
  expect(await queuedActions(superDb, ada.id)).toEqual(['sign-in.repeated-failures'])
})

test('wrong codes sent at the same moment end the session, reported once', async () => {
  const pending = await signIn(ada.email, PASSWORD)
  await Promise.all(Array.from({ length: 8 }, () => withCode(pending, wrongCode(ada))))
  expect(await sessionStatus(cookieOf(pending))).toBe(401)
  expect(await queuedActions(superDb, ada.id)).toEqual(['sign-in.repeated-failures'])
})

test('a wrong code in a session that another request has just ended is not reported', async () => {
  const pending = await signIn(ada.email, PASSWORD)
  await withCode(pending, wrongCode(ada))
  let late: Promise<LightMyRequestResponse> | undefined
  await superDb.transaction(async (tx) => {
    // The late request passes the guard from another address, then waits for the count of the account.
    await tx.select().from(rateLimit).for('update')
    const options = { cookie: cookieOf(pending), body: { code: wrongCode(ada) }, ip: '203.0.113.151' }
    late = call('POST', '/api/session/second-factor', options)
    await untilWaiting(superDb, 1)
    await tx.update(session).set({ revokedAt: sql`now()` }).where(eq(session.userId, ada.id))
  })
  expect((await late)?.json()).toEqual({ code: 'INVALID_CODE' })
  expect(await queuedActions(superDb, ada.id)).toEqual([])
})

test('ten wrong codes spread over three sessions lock the account', async () => {
  const sessions = [
    await signIn(ada.email, PASSWORD),
    await signIn(ada.email, PASSWORD),
    await signIn(ada.email, PASSWORD),
  ]
  const [first, second, third] = sessions as [LightMyRequestResponse, LightMyRequestResponse, LightMyRequestResponse]
  const send = (pending: LightMyRequestResponse, code: string, ip: string) =>
    call('POST', '/api/session/second-factor', { cookie: cookieOf(pending), body: { code }, ip })
  for (const [index, pending] of [first, first, first, second, second, second, third, third, third, third].entries()) {
    expect((await send(pending, wrongCode(ada), `203.0.113.${140 + index}`)).json()).toEqual({ code: 'INVALID_CODE' })
  }
  const refused = await send(first, codeFor(ada), '203.0.113.150')
  expect([refused.statusCode, refused.json().code]).toEqual([429, 'RATE_LIMITED'])
  expect(await queuedActions(superDb, ada.id)).toEqual(['sign-in.repeated-failures'])
})

// ---------------------------------------------------------------------------------------------------------------------
// The account
// ---------------------------------------------------------------------------------------------------------------------

const PASSWORD_PROMPTS = [
  ['recovery-codes', (password: string) => ({ password })],
  ['second-factor/reset', (password: string) => ({ password })],
  ['password', (currentPassword: string) => ({ currentPassword, newPassword: NEW_PASSWORD })],
] as const

test.each(PASSWORD_PROMPTS)('the fifth wrong password at /api/account/%s ends the session', async (path, body) => {
  const cookie = cookieOf(await fullSession(ada))
  const send = (password: string) => call('POST', `/api/account/${path}`, { cookie, body: body(password) })
  for (let attempt = 0; attempt < 5; attempt++) {
    expect(result(await send(WRONG))).toEqual([401, { code: 'INVALID_CREDENTIALS' }])
  }
  expect(result(await send(PASSWORD))).toEqual([401, { code: 'UNAUTHENTICATED' }])
})

test('wrong passwords typed in the account count like those of the sign-in', async () => {
  const cookies = [cookieOf(await fullSession(ada)), (await seedSession(superDb, ada.id, 'password+totp')).cookie]
  for (const cookie of cookies) {
    for (let attempt = 0; attempt < 5; attempt++) {
      await call('POST', '/api/account/recovery-codes', { cookie, body: { password: WRONG } })
    }
  }
  expect((await signIn(ada.email, PASSWORD)).json().code).toBe('RATE_LIMITED')
  expect(await queuedActions(superDb, ada.id)).toEqual(['sign-in.repeated-failures'])
})

test('new recovery codes replace the old ones', async () => {
  const cookie = cookieOf(await fullSession(ada))
  const answer = await call('POST', '/api/account/recovery-codes', { cookie, body: { password: PASSWORD } })
  expect(answer.statusCode).toBe(200)
  expect(answer.json().recoveryCodes).toHaveLength(10)
  const recover = async (code: string | undefined) => {
    const pending = cookieOf(await signIn(ada.email, PASSWORD))
    return (await call('POST', '/api/session/recovery-code', { cookie: pending, body: { code } })).statusCode
  }
  expect([await recover(ada.recoveryCodes[0]), await recover(answer.json().recoveryCodes[0])]).toEqual([401, 200])
  expect(await sessionStatus(cookie)).toBe(200)
  expect(await queuedActions(superDb, ada.id)).toEqual(['second-factor.recovery-codes-renewed'])
  expect(await queuedTo(superDb, 'second-factor-changed')).toEqual([ada.email])
})

test('recovery codes asked for twice at the same moment leave ten', async () => {
  const sessions = [
    await seedSession(superDb, ada.id, 'password+totp'),
    await seedSession(superDb, ada.id, 'password+totp'),
  ]
  const renew = ({ cookie }: { cookie: string }) =>
    call('POST', '/api/account/recovery-codes', { cookie, body: { password: PASSWORD } })
  expect(statuses(await whileLocked(ada.id, () => sessions.map(renew)))).toEqual([200, 200])
  expect(await superDb.select().from(recoveryCode).where(eq(recoveryCode.userId, ada.id))).toHaveLength(10)
})

test('a second factor that is reset must be set up again', async () => {
  const [full, other] = [await fullSession(ada), await seedSession(superDb, ada.id, 'password+totp')]
  const body = { password: PASSWORD }
  const answer = await call('POST', '/api/account/second-factor/reset', { cookie: cookieOf(full), body })
  expect(result(answer)).toEqual([200, { next: 'second-factor-setup' }])
  expect([await sessionStatus(cookieOf(full)), await sessionStatus(other.cookie)]).toEqual([401, 401])
  const pending = (await call('GET', '/api/session', { cookie: cookieOf(answer) })).json()
  expect([pending.method, pending.next]).toEqual(['password', 'second-factor-setup'])
  const recovery = { code: ada.recoveryCodes[0] }
  const recovered = await call('POST', '/api/session/recovery-code', { cookie: cookieOf(answer), body: recovery })
  expect(result(recovered)).toEqual([401, { code: 'INVALID_CODE' }])
  expect((await confirm(cookieOf(answer), await setUp(cookieOf(answer)))).statusCode).toBe(200)
  expect(await queuedActions(superDb, ada.id)).toEqual(['second-factor.reset', 'second-factor.enrolled'])
  expect(await queuedTo(superDb, 'second-factor-changed')).toEqual([ada.email, ada.email])
})

test('a password change ends the other sessions and the links sent before it', async () => {
  const token = await resetToken(ada.email)
  const [mine, other] = [cookieOf(await fullSession(ada)), (await seedSession(superDb, ada.id, 'password+totp')).cookie]
  const change = (newPassword: string) =>
    call('POST', '/api/account/password', { cookie: mine, body: { currentPassword: PASSWORD, newPassword } })
  expect(result(await change('too short'))).toEqual([422, { code: 'WEAK_PASSWORD', reason: 'too-short' }])
  expect(result(await change(ada.email))).toEqual([422, { code: 'WEAK_PASSWORD', reason: 'is-email' }])
  expect((await change(NEW_PASSWORD)).statusCode).toBe(204)
  expect([await sessionStatus(mine), await sessionStatus(other)]).toEqual([200, 401])
  await expect.poll(() => mailbox.subjectsFor(ada.email)).toContain('Your Reimbear password was changed')
  expect(result(await reset(token, 'another long password'))).toEqual([400, { code: 'INVALID_TOKEN' }])
  expect(await queuedActions(superDb, ada.id)).toEqual(['password.changed'])
  expect([(await signIn(ada.email, PASSWORD)).statusCode, (await signIn(ada.email, NEW_PASSWORD)).statusCode]).toEqual([
    401, 200,
  ])
})

test('the name and the language can be changed, and nothing else', async () => {
  const cookie = cookieOf(await fullSession(ada))
  const patch = (body: object, as = cookie) => call('PATCH', '/api/account', { cookie: as, body })
  const user = { id: ada.id, name: 'Ada Lovelace', email: ada.email, locale: 'it' }
  expect(result(await patch({ name: ' Ada Lovelace ', locale: 'it' }))).toEqual([200, { user }])
  expect((await call('GET', '/api/session', { cookie })).json().user).toEqual(user)
  for (const body of [{ emailVerifiedAt: '2026-01-01' }, { locale: 'es' }, { name: 'https://evil.test' }, {}]) {
    expect(result(await patch(body))).toEqual([400, { code: 'INVALID_REQUEST' }])
  }
  const provided = await seedSession(superDb, ada.id, 'saml', { sso })
  expect(result(await patch({ name: 'Mallory' }, provided.cookie))).toEqual([
    403,
    { code: 'PASSWORD_SESSION_REQUIRED' },
  ])
  expect(result(await patch({ locale: 'de' }, provided.cookie))).toEqual([200, { user: { ...user, locale: 'de' } }])
})

test('a new name is recorded with the old one, and nothing is when the name stays', async () => {
  const cookie = cookieOf(await fullSession(ada))
  const patch = async (body: object) => (await call('PATCH', '/api/account', { cookie, body })).statusCode
  expect([await patch({ name: 'Someone', locale: 'fr' }), await patch({ locale: 'en' })]).toEqual([200, 200])
  expect(await queuedActions(superDb, ada.id)).toEqual([])
  // Two changes at once: each one tells the name that it replaces.
  expect(await Promise.all([patch({ name: 'Ada' }), patch({ name: 'Eve' })])).toEqual([200, 200])
  const changes = await queuedAccountEvents(superDb, ada.id)
  expect(changes.map(({ action }) => action)).toEqual(['name.changed', 'name.changed'])
  const [one, other] = changes.map(({ data }) => data)
  const [first, second] = one?.previousName === 'Someone' ? [one, other] : [other, one]
  expect(first?.previousName).toBe('Someone')
  expect(second?.previousName).toBe(first?.name)
  expect([first?.name, second?.name].sort()).toEqual(['Ada', 'Eve'])
})

test('a person sees and ends their own sessions only', async () => {
  const bob = await person('bob', { secondFactor: true })
  const theirs = await seedSession(superDb, bob.id, 'password+totp')
  const [mine, other] = [
    await seedSession(superDb, ada.id, 'password+totp'),
    await seedSession(superDb, ada.id, 'saml', { sso }),
  ]
  await seedSession(superDb, ada.id, 'password+totp', { revoked: true })
  await seedSession(superDb, ada.id, 'password+totp', { idleExpired: true })
  const list = async () => (await call('GET', '/api/account/sessions', { cookie: mine.cookie })).json().sessions
  const time = expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/)
  const sessions = await list()
  expect(sessions).toHaveLength(2)
  expect(sessions).toEqual(
    expect.arrayContaining([
      { id: mine.id, method: 'password+totp', createdAt: time, lastSeenAt: time, current: true },
      { id: other.id, method: 'saml', createdAt: time, lastSeenAt: time, current: false },
    ]),
  )
  const end = (id: string) => call('DELETE', `/api/account/sessions/${id}`, { cookie: mine.cookie })
  expect(result(await end(theirs.id))).toEqual([404, { code: 'NOT_FOUND' }])
  expect(await sessionStatus(theirs.cookie)).toBe(200)
  expect([(await end(other.id)).statusCode, (await end(other.id)).statusCode]).toEqual([204, 404])
  expect([await sessionStatus(other.cookie), await sessionStatus(mine.cookie)]).toEqual([401, 200])
  expect(result(await end('not-an-id'))).toEqual([400, { code: 'INVALID_REQUEST' }])
  expect((await end(mine.id)).headers['set-cookie']).toContain('Max-Age=0')
})

test('an SSO session sees and ends the sessions of its company only', async () => {
  const [mine, sibling, elsewhere, password] = [
    await seedSession(superDb, ada.id, 'saml', { sso }),
    await seedSession(superDb, ada.id, 'saml', { sso }),
    await seedSession(superDb, ada.id, 'saml', { sso: otherSso }),
    await seedSession(superDb, ada.id, 'password+totp'),
  ]
  const { sessions } = (await call('GET', '/api/account/sessions', { cookie: mine.cookie })).json()
  expect(sessions.map(({ id }: { id: string }) => id).sort()).toEqual([mine.id, sibling.id].sort())
  const end = async (id: string) =>
    (await call('DELETE', `/api/account/sessions/${id}`, { cookie: mine.cookie })).statusCode
  expect([await end(elsewhere.id), await end(password.id), await end(sibling.id)]).toEqual([404, 404, 204])
})

// ---------------------------------------------------------------------------------------------------------------------
// The reset
// ---------------------------------------------------------------------------------------------------------------------

test('a password reset ends other sessions, and its token cannot be read in the database', async () => {
  const oldSession = await fullSession(ada)
  const [token, older] = [await resetToken(ada.email), await emailTokensOf(ada.id)]
  expect(older).toBe(1)
  expect(JSON.stringify(await rawRows(superDb, 'auth.email_token'))).not.toContain(token)
  // A password that is refused does not use up the link.
  expect(result(await reset(token, 'too short'))).toEqual([422, { code: 'WEAK_PASSWORD', reason: 'too-short' }])
  expect((await reset(token, NEW_PASSWORD)).statusCode).toBe(204)
  expect(await sessionStatus(cookieOf(oldSession))).toBe(401)
  expect(result(await reset(token, 'another long password'))).toEqual([400, { code: 'INVALID_TOKEN' }])
  expect(await queuedActions(superDb, ada.id)).toEqual(['password.reset'])
  expect(await queuedTo(superDb, 'password-changed')).toEqual([ada.email])
  expect(result(await signIn(ada.email, NEW_PASSWORD))).toEqual([200, { next: 'second-factor' }])
})

test('a link that is over or was never sent resets nothing', async () => {
  const token = await resetToken(ada.email)
  await superDb.update(emailToken).set({ expiresAt: sql`now()` }).where(eq(emailToken.userId, ada.id))
  for (const wrong of [token, 'x'.repeat(43)]) {
    expect(result(await reset(wrong, NEW_PASSWORD))).toEqual([400, { code: 'INVALID_TOKEN' }])
  }
})

test("an address that is nobody's gets no link", async () => {
  const nobody = newAddress('nobody')
  for (const email of [nobody, 'nobody']) {
    expect(result(await call('POST', '/api/password/forgot', { body: { email } }))).toEqual([200, { ok: true }])
  }
  await deps.outbox.dispatch()
  const waiting = await superDb.select().from(outboxRow).where(isNull(outboxRow.dispatchedAt))
  expect([waiting, await queuedEmails(superDb, 'reset-password')]).toEqual([[], []])
  expect(await mailbox.count(nobody)).toBe(0)
})

test('the reset email is in the language of the person, and the fourth in an hour is not sent', async () => {
  const someone = await person('someone', { locale: 'de' })
  for (let attempt = 0; attempt < 4; attempt++) {
    const answer = await call('POST', '/api/password/forgot', { body: { email: someone.email } })
    expect(result(answer)).toEqual([200, { ok: true }])
  }
  await deps.outbox.dispatch()
  const emails = await queuedEmails(superDb, 'reset-password')
  expect(emails.map(({ to, locale }) => [to, locale])).toEqual(Array(3).fill([someone.email, 'de']))
})

test.each([
  [
    'two resets',
    async () => [await tokenRow(), await tokenRow()].map((token) => () => reset(token, NEW_PASSWORD)),
    [204, 400],
  ],
  [
    'two password changes',
    async () => {
      const cookies = [
        await seedSession(superDb, ada.id, 'password+totp'),
        await seedSession(superDb, ada.id, 'password+totp'),
      ]
      const body = { currentPassword: PASSWORD, newPassword: NEW_PASSWORD }
      return cookies.map(
        ({ cookie }) =>
          () =>
            call('POST', '/api/account/password', { cookie, body }),
      )
    },
    [204, 401],
  ],
  [
    'a password change and a reset',
    async () => {
      const [{ cookie }, token] = [await seedSession(superDb, ada.id, 'password+totp'), await tokenRow()]
      const body = { currentPassword: PASSWORD, newPassword: NEW_PASSWORD }
      return [
        () => call('POST', '/api/account/password', { cookie, body }),
        () => reset(token, 'another long password'),
      ]
    },
    // Whichever is first, the other finds its session or its link over.
    [204, expect.toSatisfy((status) => status === 400 || status === 401)],
  ],
  [
    'two resets of the second factor',
    async () => {
      const cookies = [
        await seedSession(superDb, ada.id, 'password+totp'),
        await seedSession(superDb, ada.id, 'password+totp'),
      ]
      const body = { password: PASSWORD }
      return cookies.map(
        ({ cookie }) =>
          () =>
            call('POST', '/api/account/second-factor/reset', { cookie, body }),
      )
    },
    [200, 401],
  ],
  [
    'a code and a reset of the second factor',
    async () => {
      const [pending, { cookie }] = [
        await signIn(ada.email, PASSWORD),
        await seedSession(superDb, ada.id, 'password+totp'),
      ]
      const body = { password: PASSWORD }
      return [
        () => call('POST', '/api/account/second-factor/reset', { cookie, body }),
        async () => {
          await untilWaiting(superDb, 1)
          return withCode(pending, codeFor(ada))
        },
      ]
    },
    // The reset waits first, and ends the session that the code would have completed.
    [200, 401],
  ],
])('%s at the same moment do not block each other', async (_, prepare, expected) => {
  const requests = await prepare()
  expect(statuses(await whileLocked(ada.id, () => requests.map((send) => send())))).toEqual(expected)
})

/** Writes a link to reset the password of Ada, and returns its token. */
async function tokenRow(): Promise<string> {
  const before = await emailTokensOf(ada.id)
  await resetToken(ada.email)
  expect(await emailTokensOf(ada.id)).toBe(before + 1)
  const emails = await queuedEmails(superDb, 'reset-password')
  return emails.at(-1)?.data.link?.split('#token=')[1] ?? ''
}

test('two enrolments confirmed at the same moment give one second factor', async () => {
  const newcomer = await person('newcomer')
  const cookies = [await signIn(newcomer.email, PASSWORD), await signIn(newcomer.email, PASSWORD)].map(cookieOf)
  const secret = await setUp(cookies[0] ?? '')
  const answers = await whileLocked(newcomer.id, () => cookies.map((cookie) => confirm(cookie, secret)))
  expect(statuses(answers)).toEqual([200, 401])
  expect(await superDb.select().from(recoveryCode).where(eq(recoveryCode.userId, newcomer.id))).toHaveLength(10)
})

// ---------------------------------------------------------------------------------------------------------------------
// Sign-up, when it is open
// ---------------------------------------------------------------------------------------------------------------------

test('someone signs up, proves the address and signs in', async () => {
  const email = newAddress('nora')
  expect(result(await signUp(email, { locale: 'fr' }))).toEqual([200, { ok: true }])
  const token = await tokenFromEmail(email)
  expect(JSON.stringify(await rawRows(superDb, 'auth.email_token'))).not.toContain(token)
  expect(await mailbox.subjectsFor(email)).toEqual(['Confirmez votre adresse e-mail'])
  expect((await verify(token, PASSWORD)).statusCode).toBe(204)
  expect(result(await verify(token, PASSWORD))).toEqual([400, { code: 'INVALID_TOKEN' }])
  const pending = await signIn(email, PASSWORD)
  expect(result(pending)).toEqual([200, { next: 'second-factor-setup' }])
  const { user } = (await call('GET', '/api/session', { cookie: cookieOf(pending) })).json()
  expect(user).toMatchObject({ name: 'Nora', email, locale: 'fr' })
})

test("a stranger's sign-up gives nothing over the address, and its owner takes it back", async () => {
  const email = newAddress('nora')
  await signUp(email, { name: 'Mallory', password: 'the password of a stranger' })
  const token = await tokenFromEmail(email)
  expect((await verify(token, 'what Nora would type')).json()).toEqual({ code: 'INVALID_CREDENTIALS' })
  expect((await reset(await resetToken(email), PASSWORD)).statusCode).toBe(204)
  expect((await verify(token, PASSWORD)).json()).toEqual({ code: 'INVALID_TOKEN' })
  expect((await signIn(email, 'the password of a stranger')).statusCode).toBe(401)
  expect((await signIn(email, PASSWORD)).statusCode).toBe(200)
})

test('a sign-up followed by a sign-in does not tell whether the address was taken', async () => {
  const ssoOnly = await seedPerson(superDb, { email: newAddress('sso-only') })
  const mine = 'the password of a stranger'
  /** What a stranger sees, up to the attempt that the account refuses, and how much work each address left. */
  const probe = async (email: string, network: number) => {
    await superDb.delete(outboxRow)
    const answers = [await signUp(email, { password: mine }, `198.51.${network}.1`)]
    // Three from each client, so that only the limit of the account refuses one.
    for (let attempt = 0; attempt < 11; attempt++)
      answers.push(await signIn(email, mine, `198.51.${network}.${2 + Math.floor(attempt / 3)}`))
    const refusals = await superDb.select().from(outboxRow).where(eq(outboxRow.kind, 'refused-sign-in'))
    // Nothing of this is left to write emails during the next test.
    await deps.outbox.dispatch()
    return { answers: answers.map((answer) => [answer.statusCode, seen(answer)]), refusals: refusals.length }
  }
  const seen = (answer: LightMyRequestResponse) => {
    const { retryAfter, ...body } = answer.json()
    return { ...body, waits: retryAfter !== undefined, headers: Object.keys(answer.headers).sort() }
  }
  const free = await probe(newAddress('nobody'), 1)
  expect(free.answers.map(([status]) => status)).toEqual([200, ...Array(10).fill(401), 429])
  expect(free.refusals).toBe(10)
  expect(await probe(ada.email, 2)).toEqual(free)
  expect(await probe(ssoOnly.email, 3)).toEqual(free)
})

test('sign-ins before the address is verified send three links an hour with the sign-up', async () => {
  const email = newAddress('nora')
  await signUp(email)
  const first = await tokenFromEmail(email)
  for (let attempt = 0; attempt < 4; attempt++) {
    await signIn(email, PASSWORD)
    await deps.outbox.dispatch()
  }
  expect(await queuedTo(superDb, 'verify-email')).toEqual([email, email, email])
  expect((await verify(first, PASSWORD)).statusCode).toBe(204)
})

test('a sign-up replaces one that was never verified, with its link', async () => {
  const email = newAddress('nora')
  await signUp(email, { password: 'the password of a stranger' })
  const old = await tokenFromEmail(email)
  await signUp(email)
  await expect.poll(() => mailbox.count(email)).toBe(2)
  const token = await tokenFromEmail(email)
  expect((await verify(old, 'the password of a stranger')).json()).toEqual({ code: 'INVALID_TOKEN' })
  expect((await verify(token, PASSWORD)).statusCode).toBe(204)
})

test('a link serves the purpose that it was sent for', async () => {
  const email = newAddress('nora')
  await signUp(email)
  const token = await tokenFromEmail(email)
  expect((await reset(token, NEW_PASSWORD)).json()).toEqual({ code: 'INVALID_TOKEN' })
  expect((await verify(await resetToken(email), PASSWORD)).json()).toEqual({ code: 'INVALID_TOKEN' })
})

test('wrong passwords typed with a link count like those of the sign-in', async () => {
  const email = newAddress('nora')
  await signUp(email)
  const token = await tokenFromEmail(email)
  for (let attempt = 0; attempt < 10; attempt++) {
    const ip = `203.0.113.${160 + attempt}`
    await call('POST', '/api/email/verify', { body: { token, password: WRONG }, ip })
  }
  expect((await verify(token, PASSWORD)).json().code).toBe('RATE_LIMITED')
  expect((await signIn(email, PASSWORD, '203.0.113.170')).json().code).toBe('RATE_LIMITED')
})

test('a sign-up for an address that is taken says nothing and changes nothing', async () => {
  const [before] = await superDb.select().from(authUser).where(eq(authUser.id, ada.id))
  expect(result(await signUp(ada.email, { name: 'Mallory', password: NEW_PASSWORD }))).toEqual([200, { ok: true }])
  expect(await superDb.select().from(authUser).where(eq(authUser.id, ada.id))).toEqual([before])
  expect(await queuedEmails(superDb, 'verify-email')).toEqual([])
})

test('the fourth sign-up for one address in an hour changes nothing and sends nothing', async () => {
  const email = newAddress('nora')
  for (let attempt = 0; attempt < 4; attempt++) {
    expect(result(await signUp(email, { name: `Nora ${attempt}` }))).toEqual([200, { ok: true }])
  }
  expect(await queuedTo(superDb, 'verify-email')).toEqual([email, email, email])
  expect(await superDb.select({ name: authUser.name }).from(authUser).where(eq(authUser.email, email))).toEqual([
    { name: 'Nora 2' },
  ])
})

test('a sign-up is refused for a weak password, a false address or a false name', async () => {
  const email = newAddress('nora')
  expect(result(await signUp(email, { password: 'short' }))).toEqual([
    422,
    { code: 'WEAK_PASSWORD', reason: 'too-short' },
  ])
  expect(result(await signUp('nora'))).toEqual([400, { code: 'INVALID_REQUEST' }])
  expect(result(await signUp(email, { name: ' ' }))).toEqual([400, { code: 'INVALID_REQUEST' }])
  const created = and(eq(authUser.email, email), isNull(authUser.emailVerifiedAt))
  expect(await superDb.select().from(authUser).where(created)).toEqual([])
})

test('nobody signs up before the first company exists', async () => {
  const empty = await createTestDatabase()
  const fresh = await startTestServer(empty, { env: { SIGNUPS: 'open' } })
  try {
    const body = { name: 'Nora', email: newAddress('nora'), password: PASSWORD, locale: 'en' }
    expect(result(await fresh.call('POST', '/api/sign-up', { body }))).toEqual([409, { code: 'SETUP_NEEDED' }])
  } finally {
    await fresh.stop()
    await empty.drop()
  }
})

test('the routes to sign up do not exist while sign-ups are closed', async () => {
  const closed = await startTestServer(database)
  try {
    for (const path of ['/api/sign-up', '/api/email/verify']) {
      expect(result(await closed.call('POST', path, { body: {} }))).toEqual([404, { code: 'NOT_FOUND' }])
    }
    // An account that was left unverified gets no link, because no route takes it. A reset still verifies it.
    const { email } = await person('unverified', { verified: false })
    const refused = await closed.call('POST', '/api/session/password', { body: { email, password: PASSWORD } })
    expect(result(refused)).toEqual([401, { code: 'INVALID_CREDENTIALS' }])
    expect(await superDb.select().from(outboxRow)).toEqual([])
  } finally {
    await closed.stop()
  }
})
