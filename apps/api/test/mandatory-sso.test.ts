import { setTimeout as delay } from 'node:timers/promises'
import type { Role } from '@reimbear/core'
import { eq, sql } from 'drizzle-orm'
import type { LightMyRequestResponse } from 'fastify'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { flowCookieName, sessionCookieName } from '../src/auth/cookies.ts'
import { hashToken } from '../src/auth/tokens.ts'
import { base32Decode, hotp } from '../src/auth/totp.ts'
import { session, totp } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { queuedEmails, queuedTo, seedCompany, seedMember } from './support/identity.ts'
import type { Mailbox } from './support/mailpit.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { actionsOf as actionsIn } from './support/rows.ts'
import { createFakeIdp, requestIdOf } from './support/saml-idp.ts'
import { type Call, startTestServer } from './support/server.ts'
import { valid } from './valid-env.ts'

// The life of a company that makes single sign-on mandatory, through the routes alone. The tests follow each other, and
// each starts from what the one before it left.

type Person = { userId: string; memberId: string; email: string; secret: Buffer }

const PASSWORD = 'correct horse battery staple'
const ANNOUNCEMENT = 'Emergency access used in Acme'
const publicUrl = new URL(valid.PUBLIC_URL)
const FLOW_COOKIE = flowCookieName(publicUrl)
const SESSION_COOKIE = sessionCookieName(publicUrl)

/** What the DNS answers. */
const txtRecords = new Map<string, string[][]>()
const idp = createFakeIdp()

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let mailbox: Mailbox
let acme: { id: string }
let bravo: { id: string }
let provider: { id: string }
/** The first administrator of Acme, with emergency access. */
let eve: Person
/** Administers Acme too, and is an employee of Bravo. */
let ada: Person
/** The accountant of Acme. */
let chloe: Person

/** Each test has a client address of its own, because the public routes count the requests of each. */
let ip = '198.51.100.0'
let tests = 0

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database, {
    background: true,
    build: { resolveTxt: async (name) => txtRecords.get(name) ?? [] },
  })
  mailbox = server.mailbox

  const setUp = await call('POST', '/api/setup', {
    body: {
      token: valid.SETUP_TOKEN,
      companyName: 'Acme',
      country: 'FR',
      locale: 'en',
      name: 'Eve',
      email: 'eve@acme.test',
      password: PASSWORD,
    },
  })
  expect(setUp.statusCode, setUp.body).toBe(201)
  acme = { id: setUp.json().companyId }
  const evesSecret = await enrol(sessionOf(setUp))
  const cookie = await signInWithCode('eve@acme.test', evesSecret)
  const adasSecret = await join(cookie, { name: 'Ada', email: 'ada@acme.test', roles: ['admin'] })
  const chloesSecret = await join(cookie, { name: 'Chloé', email: 'chloe@acme.test', roles: ['accountant'] })

  const { members } = (await call('GET', '/api/members', { cookie, company: acme.id })).json()
  const personOf = (email: string, secret: Buffer): Person => {
    const { id: memberId, userId } = members.find((member: { email: string }) => member.email === email)
    return { userId, memberId, email, secret }
  }
  eve = personOf('eve@acme.test', evesSecret)
  ada = personOf('ada@acme.test', adasSecret)
  chloe = personOf('chloe@acme.test', chloesSecret)

  provider = await registerProvider(cookie)
  await testProvider(cookie, eve.email)

  bravo = await seedCompany(superDb, { name: 'Bravo' })
  await seedMember(superDb, bravo.id, ada.userId, ['employee'])
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

beforeEach(() => {
  tests += 1
  ip = `198.51.100.${tests}`
})

const call: Call = (method, url, options) => server.call(method, url, { ip, ...options })
const actionsOf = (companyId: string) => actionsIn(superDb, companyId)

const cookieIn = (answer: LightMyRequestResponse, name: string): string => {
  const value = answer.cookies.find((cookie) => cookie.name === name)?.value
  if (!value) throw new Error(`The answer ${answer.statusCode} gives no cookie ${name}: ${answer.body}`)
  return `${name}=${value}`
}
const sessionOf = (answer: LightMyRequestResponse) => cookieIn(answer, SESSION_COOKIE)

const codeFor = (secret: Buffer) => hotp(secret, Math.floor(Date.now() / 30_000))

/** Sets up the second factor of a person who just got an account, and returns its secret. */
async function enrol(cookie: string): Promise<Buffer> {
  const secret = base32Decode((await call('POST', '/api/second-factor/setup', { cookie })).json().secret)
  const confirmed = await call('POST', '/api/second-factor/confirm', { cookie, body: { code: codeFor(secret) } })
  expect(confirmed.statusCode, confirmed.body).toBe(200)
  return secret
}

/** Signs in with the password and a code of the app, and returns the session. */
async function signInWithCode(email: string, secret: Buffer): Promise<string> {
  // A code works once, and the tests sign in more often than codes change.
  await superDb.update(totp).set({ lastStep: 0 })
  const pending = await call('POST', '/api/session/password', { body: { email, password: PASSWORD } })
  expect(pending.json()).toEqual({ next: 'second-factor' })
  const opened = await call('POST', '/api/session/second-factor', {
    cookie: sessionOf(pending),
    body: { code: codeFor(secret) },
  })
  expect(opened.json()).toEqual({ next: null })
  return sessionOf(opened)
}

const fullSession = ({ email, secret }: Person) => signInWithCode(email, secret)

/** Invites someone, who accepts with the link of the email and sets up a second factor. Returns its secret. */
async function join(cookie: string, person: { name: string; email: string; roles: Role[] }): Promise<Buffer> {
  const { name, email, roles } = person
  const invited = await call('POST', '/api/invitations', { cookie, company: acme.id, body: { email, roles } })
  expect(invited.statusCode, invited.body).toBe(201)
  const sent = (await queuedEmails(superDb, 'invitation')).find(({ to }) => to === email)
  const link = new URLSearchParams(new URL(sent?.data.link ?? '').hash.slice(1))
  const accepted = await call('POST', '/api/invitations/accept', {
    body: { companyId: link.get('company'), token: link.get('token'), email, name, password: PASSWORD, locale: 'en' },
  })
  expect(accepted.json()).toEqual({ next: 'second-factor-setup' })
  return enrol(sessionOf(accepted))
}

/** Adds the fake identity provider to Acme, with the domain `acme.test`, which Acme proves to own. */
async function registerProvider(cookie: string): Promise<{ id: string }> {
  const post = (path: string, body: object) =>
    call('POST', `/api/sso/providers${path}`, { cookie, company: acme.id, body })
  const added = await post('', {
    kind: 'saml',
    name: 'Acme SSO',
    idpEntityId: idp.entityId,
    ssoUrl: idp.ssoUrl,
    certificates: [idp.certificate],
  })
  expect(added.statusCode, added.body).toBe(201)
  const { id } = added.json()
  const { record } = (await post(`/${id}/domains`, { domain: 'acme.test' })).json()
  txtRecords.set(record.name, [[record.value]])
  expect((await post(`/${id}/verify-domain`, { domain: 'acme.test' })).json()).toEqual({ verified: true })
  return { id }
}

/** Signs in at the identity provider, which was just asked to, and brings its response back as the browser does. */
async function answerOfIdp(started: LightMyRequestResponse, email: string): Promise<LightMyRequestResponse> {
  expect(started.statusCode, started.body).toBe(200)
  const path = `/api/sso/${acme.id}/${provider.id}/saml`
  const response = idp.respond(
    {
      requestId: requestIdOf(started.json().url),
      acsUrl: `${publicUrl.origin}${path}/acs`,
      audience: `${publicUrl.origin}${path}/metadata`,
    },
    { email },
  )
  return call('POST', `${path}/acs`, {
    cookie: cookieIn(started, FLOW_COOKIE),
    origin: idp.entityId,
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ SAMLResponse: response }).toString(),
  })
}

async function testProvider(cookie: string, email: string): Promise<void> {
  const started = await call('POST', `/api/sso/providers/${provider.id}/test`, { cookie, company: acme.id })
  const answer = await answerOfIdp(started, email)
  expect([answer.statusCode, answer.headers.location]).toEqual([303, `/settings/sso?tested=${provider.id}`])
}

const signInThroughSamlAnswer = async (email: string) =>
  answerOfIdp(await call('POST', `/api/sso/${acme.id}/${provider.id}/start`, { body: {} }), email)

async function signInThroughSaml(email: string): Promise<string> {
  const answer = await signInThroughSamlAnswer(email)
  expect(answer.statusCode, answer.body).toBe(303)
  return sessionOf(answer)
}

const requireSso = async (person: Person) =>
  call('PATCH', '/api/companies/current', {
    cookie: await fullSession(person),
    company: acme.id,
    body: { ssoRequired: true },
  })

/** Makes a session older, as if it had been opened some minutes earlier. */
async function ageSession(cookie: string, minutes: number): Promise<void> {
  const aged = await superDb
    .update(session)
    .set({ createdAt: sql`${session.createdAt} - make_interval(mins => ${minutes})` })
    .where(eq(session.tokenHash, hashToken(cookie.slice(cookie.indexOf('=') + 1))))
    .returning({ id: session.id })
  expect(aged).toHaveLength(1)
}

test('a password session works where SSO is optional and is refused where it is required', async () => {
  const [password, sso] = [await fullSession(ada), await signInThroughSaml('ada@acme.test')]
  const current = async (cookie: string, company: string) => {
    const answer = await call('GET', '/api/companies/current', { cookie, company })
    return answer.statusCode === 200 ? 200 : [answer.statusCode, answer.json().code]
  }
  expect([await current(password, acme.id), await current(password, bravo.id)]).toEqual([200, 200])
  expect((await requireSso(eve)).statusCode).toBe(200)
  expect([await current(password, acme.id), await current(password, bravo.id)]).toEqual([[403, 'SSO_REQUIRED'], 200])
  expect([await current(sso, acme.id), await current(sso, bravo.id)]).toEqual([200, [403, 'SSO_SESSION_OTHER_COMPANY']])
})

test('emergency access is announced once and ends after an hour', async () => {
  // The identity provider is down: Eve signs in with her password and her code.
  const emergency = await fullSession(eve)
  const members = (cookie: string) => call('GET', '/api/members', { cookie, company: acme.id })
  for (let request = 0; request < 3; request++) expect((await members(emergency)).statusCode).toBe(200)

  for (const admin of [eve, ada]) {
    await expect.poll(() => mailbox.subjectsFor(admin.email)).toContain(ANNOUNCEMENT)
    expect((await mailbox.subjectsFor(admin.email)).filter((subject) => subject === ANNOUNCEMENT)).toHaveLength(1)
  }
  expect(await mailbox.subjectsFor(chloe.email)).not.toContain(ANNOUNCEMENT)
  // Those that were not delivered yet count too.
  expect(await queuedTo(superDb, 'alert-emergency-access')).toEqual([ada.email, eve.email])
  expect((await actionsOf(acme.id)).filter((action) => action === 'emergency-access.used')).toHaveLength(1)

  await ageSession(emergency, 61)
  const late = await members(emergency)
  expect([late.statusCode, late.json()]).toEqual([403, { code: 'EMERGENCY_SESSION_EXPIRED' }])
  expect((await members(await fullSession(eve))).statusCode).toBe(200)
})

test('while SSO is required, the company keeps its emergency administrator and its tested provider', async () => {
  const cookie = await fullSession(eve)
  const send = async (method: string, url: string, body?: object) => {
    const answer = await call(method, url, { cookie, company: acme.id, body })
    return [answer.statusCode, answer.statusCode < 300 ? undefined : answer.json().code]
  }
  const ofProvider = `/api/sso/providers/${provider.id}`
  const requireSso = (ssoRequired: boolean) => send('PATCH', '/api/companies/current', { ssoRequired })
  // A change of the exchange with the provider, which must then be tested again. A new name is not one.
  const moved = { ssoUrl: 'https://idp.acme.test/moved' }

  expect(await send('PATCH', `/api/members/${eve.memberId}`, { emergencyAccess: false })).toEqual([
    409,
    'EMERGENCY_ADMIN_REQUIRED',
  ])
  expect(await send('PATCH', ofProvider, moved)).toEqual([409, 'SSO_IS_REQUIRED'])
  expect(await send('PATCH', ofProvider, { enabled: false })).toEqual([409, 'SSO_IS_REQUIRED'])
  expect(await send('DELETE', ofProvider)).toEqual([409, 'SSO_IS_REQUIRED'])
  expect(await send('PATCH', ofProvider, { name: 'Renamed' })).toEqual([200, undefined])

  expect(await requireSso(false)).toEqual([200, undefined])
  expect(await send('PATCH', ofProvider, moved)).toEqual([200, undefined])
  expect(await requireSso(true)).toEqual([409, 'SSO_NOT_TESTED'])
})

test('a provider is renamed while a role changes, and neither request blocks the other', async () => {
  const [ofEve, ofAda] = [await fullSession(eve), await fullSession(ada)]
  for (let round = 1; round <= 40; round++) {
    const roles: Role[] = round % 2 ? ['employee'] : ['accountant']
    const answers = await Promise.all([
      call('PATCH', `/api/sso/providers/${provider.id}`, {
        cookie: ofEve,
        company: acme.id,
        body: { name: `Round ${round}` },
      }),
      // A little later in each round, so that the two meet at every step of their transactions.
      delay(round / 2).then(() =>
        call('PATCH', `/api/members/${chloe.memberId}`, { cookie: ofAda, company: acme.id, body: { roles } }),
      ),
    ])
    expect(answers.map(({ statusCode, body }) => [statusCode, statusCode === 200 ? '' : body])).toEqual([
      [200, ''],
      [200, ''],
    ])
  }
})

test('a member removed in Reimbear does not come back through SSO', async () => {
  expect((await signInThroughSamlAnswer(chloe.email)).statusCode).toBe(303)
  const removed = await call('DELETE', `/api/members/${chloe.memberId}`, {
    cookie: await fullSession(eve),
    company: acme.id,
  })
  expect(removed.statusCode).toBe(200)
  const refused = await signInThroughSamlAnswer(chloe.email)
  expect([refused.statusCode, refused.body.includes('MEMBERSHIP_REMOVED')]).toEqual([403, true])
  expect(refused.cookies.some(({ name }) => name === SESSION_COOKIE)).toBe(false)
})
