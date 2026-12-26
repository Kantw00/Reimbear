import fastifyCookie from '@fastify/cookie'
import { eq, isNull, sql } from 'drizzle-orm'
import Fastify from 'fastify'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { clearSessionCookie, flowCookieName, sessionCookieName, setSessionCookie } from '../src/auth/cookies.ts'
import { createSessions, type NewSession, type SessionMethod, type Sessions } from '../src/auth/sessions.ts'
import { hashToken } from '../src/auth/tokens.ts'
import { authUser, session, totp } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { insertProvider, insertTwoCompanies } from './support/identity-rows.ts'
import { untilWaiting } from './support/locks.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { rawRows } from './support/rows.ts'

const HTTPS = new URL('https://reimbear.example')
const HTTP = new URL('http://localhost:3000')

let database: TestDatabase
let authDb: Db
let superDb: Db
let sessions: Sessions
let ada: { id: string }
let bob: { id: string }
let ssoOfA: { providerId: string; companyId: string }
let ssoOfB: { providerId: string; companyId: string }

beforeAll(async () => {
  database = await createTestDatabase()
  authDb = createDb(database.authUrl)
  superDb = createDb(database.superuserUrl)
  sessions = createSessions(authDb)
  const rows = await insertTwoCompanies(superDb)
  ;({ ada, bob } = rows)
  ssoOfA = { providerId: rows.provider.id, companyId: rows.A }
  ssoOfB = { providerId: await insertProvider(superDb, rows.B, 'Bravo SSO'), companyId: rows.B }
})

afterAll(async () => {
  await Promise.all([authDb, superDb].map((handle) => handle?.$client.end()))
  await database?.drop()
})

beforeEach(async () => {
  await superDb.delete(session)
})

/** Opens a session for Ada, or for someone else, and returns its id too. */
async function open(method: SessionMethod, options: { userId?: string; sso?: typeof ssoOfA } = {}) {
  const created = await sessions.create(authDb, { userId: ada.id, method, ...options })
  const found = await sessions.find(created.token)
  if (!found) throw new Error('The new session is not live')
  return { ...created, id: found.id }
}

/** The times of a session. */
async function timesOf(id: string) {
  const [row] = await superDb.select().from(session).where(eq(session.id, id))
  if (!row) throw new Error('The session is gone')
  return row
}

/** Writes the times of a session, given as SQL. */
async function setTimes(
  id: string,
  times: Partial<Record<'lastSeenAt' | 'idleExpiresAt' | 'absoluteExpiresAt', string>>,
) {
  const values = Object.fromEntries(Object.entries(times).map(([name, value]) => [name, sql.raw(value)]))
  await superDb.update(session).set(values).where(eq(session.id, id))
}

/** The `Set-Cookie` header of an answer that opens the session, or that ends one. */
async function cookieHeader(publicUrl: URL, opened: NewSession | null) {
  const app = Fastify()
  await app.register(fastifyCookie)
  app.get('/', (_request, reply) => {
    if (opened) setSessionCookie(reply, publicUrl, opened)
    else clearSessionCookie(reply, publicUrl)
    return reply.send()
  })
  try {
    return (await app.inject('/')).headers['set-cookie']
  } finally {
    await app.close()
  }
}

test('only the hash of a token is stored, and the cookie is protected', async () => {
  const created = await sessions.create(authDb, { userId: ada.id, method: 'password' })
  expect(created.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
  expect(created.maxAgeSeconds).toBe(600)
  const rows = await rawRows(superDb, 'auth.session')
  expect(rows).toHaveLength(1)
  expect(JSON.stringify(rows)).not.toContain(created.token)
  expect(rows[0]?.token_hash).toEqual(hashToken(created.token))
  expect(await cookieHeader(HTTPS, created)).toMatch(
    /^__Host-reimbear_session=[\w-]{43}; Max-Age=600; Path=\/; HttpOnly; Secure; SameSite=Lax$/,
  )
})

test('a server without HTTPS uses cookies that a browser accepts there', async () => {
  expect([sessionCookieName(HTTPS), flowCookieName(HTTPS)]).toEqual(['__Host-reimbear_session', '__Host-reimbear_sso'])
  expect([sessionCookieName(HTTP), flowCookieName(HTTP)]).toEqual(['reimbear_session', 'reimbear_sso'])
  expect(await cookieHeader(HTTP, { token: 'token', maxAgeSeconds: 600 })).toBe(
    'reimbear_session=token; Max-Age=600; Path=/; HttpOnly; SameSite=Lax',
  )
})

test('clearing the cookie replaces it by one that is over', async () => {
  expect(await cookieHeader(HTTPS, null)).toBe(
    '__Host-reimbear_session=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax',
  )
})

test('a session is found by its token, with its person and whether they have a second factor', async () => {
  const { id, token } = await open('saml', { sso: ssoOfA })
  const expected = {
    id,
    userId: ada.id,
    method: 'saml',
    ssoProviderId: ssoOfA.providerId,
    ssoCompanyId: ssoOfA.companyId,
    createdAt: expect.any(Date),
    hasSecondFactor: false,
  }
  expect(await sessions.find(token)).toEqual(expected)
  expect(await sessions.find(`${token}x`)).toBeNull()
  expect(await sessions.find('')).toBeNull()

  // A second factor counts once a first code has confirmed it.
  await superDb.insert(totp).values({ userId: ada.id, secretEncrypted: 'sealed' })
  try {
    expect((await sessions.find(token))?.hasSecondFactor).toBe(false)
    await superDb.update(totp).set({ confirmedAt: new Date() })
    expect(await sessions.find(token)).toEqual({ ...expected, hasSecondFactor: true })
  } finally {
    await superDb.delete(totp)
  }
})

test.each([
  ['password', 600, 600],
  ['password+totp', 43_200, 604_800],
  ['password+recovery', 43_200, 604_800],
  ['saml', 43_200, 43_200],
  ['oidc', 43_200, 43_200],
] as const)('a %s session ends after %d seconds without use and %d in all', async (method, idle, absolute) => {
  const sso = method === 'saml' || method === 'oidc' ? { sso: ssoOfA } : {}
  const { id, token, maxAgeSeconds } = await open(method, sso)
  expect(maxAgeSeconds).toBe(absolute)
  const { createdAt, idleExpiresAt, absoluteExpiresAt } = await timesOf(id)
  expect(idleExpiresAt.getTime() - createdAt.getTime()).toBe(idle * 1000)
  expect(absoluteExpiresAt.getTime() - createdAt.getTime()).toBe(absolute * 1000)

  await setTimes(id, { idleExpiresAt: 'now()' })
  expect(await sessions.find(token)).toBeNull()
  await setTimes(id, { idleExpiresAt: "now() + interval '1 minute'", absoluteExpiresAt: 'now()' })
  expect(await sessions.find(token)).toBeNull()
})

test('use never extends a session past its end', async () => {
  const { id, token } = await open('password+totp')
  await setTimes(id, {
    lastSeenAt: "now() - interval '2 minutes'",
    idleExpiresAt: "now() + interval '10 minutes'",
    absoluteExpiresAt: "now() + interval '30 minutes'",
  })
  expect(await sessions.find(token)).not.toBeNull()
  const { idleExpiresAt, absoluteExpiresAt } = await timesOf(id)
  expect(idleExpiresAt).toEqual(absoluteExpiresAt)
})

test('use is written down at most once a minute, and extends the session', async () => {
  const { id, token } = await open('password+totp')
  await setTimes(id, { lastSeenAt: "now() - interval '2 minutes'", idleExpiresAt: "now() + interval '1 minute'" })
  const before = await timesOf(id)
  await sessions.find(token)
  const after = await timesOf(id)
  expect(after.lastSeenAt.getTime()).toBeGreaterThan(before.lastSeenAt.getTime())
  expect(after.idleExpiresAt.getTime() - after.lastSeenAt.getTime()).toBe(43_200_000)
  await sessions.find(token)
  expect(await timesOf(id)).toEqual(after)
})

test('the session before the second factor is worthless after it', async () => {
  const pending = await open('password')
  const full = await authDb.transaction((tx) =>
    sessions.replace(tx, pending.id, { userId: ada.id, method: 'password+totp' }),
  )
  expect(full.maxAgeSeconds).toBe(604_800)
  expect(await sessions.find(pending.token)).toBeNull()
  const found = await sessions.find(full.token)
  expect(found).toMatchObject({ userId: ada.id, method: 'password+totp' })

  // Starting the second factor over goes back to a session that owes it.
  const again = await authDb.transaction((tx) =>
    sessions.replace(tx, found?.id ?? '', { userId: ada.id, method: 'password' }),
  )
  expect(await sessions.find(full.token)).toBeNull()
  expect(await sessions.find(again.token)).toMatchObject({ method: 'password' })
})

test('a session is replaced only when it is live, belongs to the person and may become the other', async () => {
  const replace = (id: string, method: SessionMethod) =>
    authDb.transaction((tx) => sessions.replace(tx, id, { userId: ada.id, method }))
  const saml = await open('saml', { sso: ssoOfA })
  const full = await open('password+totp')
  const pending = await open('password')
  const ofBob = await open('password', { userId: bob.id })
  const ended = await open('password')
  await sessions.revoke(authDb, ended.id)
  const expired = await open('password')
  await setTimes(expired.id, { idleExpiresAt: 'now()' })
  for (const [id, method] of [
    [saml.id, 'password+totp'],
    [saml.id, 'password+recovery'],
    [saml.id, 'password'],
    [full.id, 'password+recovery'],
    [full.id, 'saml'],
    // It would have ten new minutes, and its failures forgotten.
    [pending.id, 'password'],
    [ofBob.id, 'password+totp'],
    [ended.id, 'password+totp'],
    [expired.id, 'password+totp'],
  ] as const) {
    await expect(replace(id, method)).rejects.toThrow('The session cannot be replaced')
  }
  for (const { token } of [saml, full, pending, ofBob]) expect(await sessions.find(token)).not.toBeNull()
  expect(await superDb.$count(session)).toBe(6)
})

test('one session is replaced once, however many ask at the same time', async () => {
  const pending = await open('password')
  const outcomes = await Promise.allSettled(
    Array.from({ length: 5 }, () =>
      authDb.transaction((tx) => sessions.replace(tx, pending.id, { userId: ada.id, method: 'password+totp' })),
    ),
  )
  expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1)
})

test('the fifth failure ends a session', async () => {
  const { id, token } = await open('password')
  const other = await open('password')
  for (let failure = 1; failure <= 4; failure++) expect(await sessions.recordFailure(id)).toEqual({ ended: false })
  expect(await sessions.find(token)).not.toBeNull()
  expect(await sessions.recordFailure(id)).toEqual({ ended: true })
  expect(await sessions.find(token)).toBeNull()
  expect(await sessions.recordFailure(id)).toEqual({ ended: true })
  expect(await sessions.find(other.token)).not.toBeNull()
})

test('five failures end a session, however many codes are tried at the same time', async () => {
  const { id } = await open('password')
  const outcomes = await Promise.all(Array.from({ length: 20 }, () => sessions.recordFailure(id)))
  expect(outcomes.filter(({ ended }) => !ended)).toHaveLength(4)
  expect(await timesOf(id)).toMatchObject({ failures: 5, revokedAt: expect.any(Date) })
})

test.each(['idleExpiresAt', 'absoluteExpiresAt'])(
  'a failure past the %s of a session says that it is over',
  async (end) => {
    const { id } = await open('password')
    await setTimes(id, { [end]: 'now()' })
    expect(await sessions.recordFailure(id)).toEqual({ ended: true })
    expect(await timesOf(id)).toMatchObject({ failures: 0 })
  },
)

test('sessions are ended together: all of a person, or those of one company, one method, or all but one', async () => {
  const pending = await open('password')
  const full = await open('password+totp')
  const ofA = await open('saml', { sso: ssoOfA })
  const ofB = await open('oidc', { sso: ssoOfB })
  const ofBob = await open('password', { userId: bob.id })
  const live = async () => {
    const all = { pending, full, ofA, ofB, ofBob }
    const found = await Promise.all(Object.values(all).map((each) => sessions.find(each.token)))
    return Object.keys(all).filter((_, index) => found[index])
  }

  expect(await sessions.revokeAllOf(authDb, ada.id, { ssoCompanyId: ssoOfA.companyId })).toBe(1)
  expect(await live()).toEqual(['pending', 'full', 'ofB', 'ofBob'])
  expect(await sessions.revokeAllOf(authDb, ada.id, { onlyMethod: 'password' })).toBe(1)
  expect(await live()).toEqual(['full', 'ofB', 'ofBob'])
  expect(await sessions.revokeAllOf(authDb, ada.id, { except: full.id })).toBe(1)
  expect(await live()).toEqual(['full', 'ofBob'])
  expect(await sessions.revokeAllOf(authDb, ada.id)).toBe(1)
  expect(await live()).toEqual(['ofBob'])
  expect(await sessions.revokeAllOf(authDb, ada.id)).toBe(0)
})

test.each(['replace', 'create'] as const)('a session that %s is still opening ends with the others', async (how) => {
  const pending = await open('password')
  const input = { userId: ada.id, method: 'password+totp' } as const
  let revoking: Promise<number> | undefined
  const opened = await authDb.transaction(async (tx) => {
    const full = how === 'replace' ? await sessions.replace(tx, pending.id, input) : await sessions.create(tx, input)
    revoking = sessions.revokeAllOf(authDb, ada.id)
    await untilWaiting(superDb, 1)
    return full
  })
  expect(await revoking).toBe(how === 'replace' ? 1 : 2)
  expect(await sessions.find(opened.token)).toBeNull()
  expect(await sessions.find(pending.token)).toBeNull()
})

test('a session that is being replaced while all are ended gives no new one, and the two do not block each other', async () => {
  const pending = await open('password')
  let replacing: Promise<unknown> | undefined
  await authDb.transaction(async (tx) => {
    await tx.select({ id: authUser.id }).from(authUser).where(eq(authUser.id, ada.id)).for('update')
    replacing = authDb
      .transaction((other) => sessions.replace(other, pending.id, { userId: ada.id, method: 'password+totp' }))
      .catch((error: unknown) => error)
    await untilWaiting(superDb, 1)
    expect(await sessions.revokeAllOf(tx, ada.id)).toBe(1)
  })
  expect(await replacing).toEqual(new Error('The session cannot be replaced'))
  expect(await superDb.$count(session, isNull(session.revokedAt))).toBe(0)
})
