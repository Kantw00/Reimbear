import { randomUUID } from 'node:crypto'
import { Writable } from 'node:stream'
import { and, eq, isNotNull, sql } from 'drizzle-orm'
import type { LightMyRequestResponse } from 'fastify'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { flowCookieName, sessionCookieName } from '../src/auth/cookies.ts'
import { countOutbound } from '../src/auth/sso/outbound-limit.ts'
import { hashToken } from '../src/auth/tokens.ts'
import { authUser, membership, session, ssoFlow, ssoIdentity, ssoProvider } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { seedCompany, seedMember, seedPerson, seedProvider, seedSession } from './support/identity.ts'
import { untilWaiting } from './support/locks.ts'
import { type OidcKnobs, startOidcIdp } from './support/oidc-idp.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { countEvents, rawRows } from './support/rows.ts'
import { type Call, startTestServer } from './support/server.ts'
import { valid } from './valid-env.ts'

type Actor = { id: string; companyId: string; cookie: string }
type Provider = { id: string; companyId: string }

const publicUrl = new URL(valid.PUBLIC_URL)
const FLOW_COOKIE = flowCookieName(publicUrl)
const SESSION_COOKIE = sessionCookieName(publicUrl)

/** What the DNS answers. A name that is not there has no record. */
const txtRecords = new Map<string, string[][]>()

let database: TestDatabase
let superDb: Db
let idp: Awaited<ReturnType<typeof startOidcIdp>>
let server: Awaited<ReturnType<typeof startTestServer>>
let acme: { id: string }
let admin: Actor
let adminOfBravo: Actor
/** A provider of Acme, a French company, with the verified domain `acme.test`. */
let provider: Provider
let secondProviderOfAcme: Provider
let providerOfBravo: Provider
let verified: { id: string }
let unverified: { id: string }

/** Each test has a client address of its own, because the public routes count the requests of each. */
let ip = '198.51.100.0'
let tests = 0

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  idp = await startOidcIdp()
  server = await startTestServer(database, {
    env: { SSO_PRIVATE_ORIGINS: idp.issuer },
    build: { resolveTxt: async (name) => txtRecords.get(name) ?? [] },
    beforeReady: (app) => {
      app.get('/probe/session:any', { config: { access: 'session:any' } }, async () => ({}))
    },
  })
  acme = await seedCompany(superDb, { locale: 'fr' })
  const bravo = await seedCompany(superDb, { name: 'Bravo' })
  admin = await seedAdmin(acme.id, 'ada@acme.test')
  adminOfBravo = await seedAdmin(bravo.id, 'bob@bravo.test')
  verified = await seedPerson(superDb, { email: 'verified@acme.test' })
  unverified = await seedPerson(superDb, {
    email: 'unverified@acme.test',
    password: 'typed by a stranger',
    verified: false,
  })
  provider = await register(admin, 'acme.test')
  secondProviderOfAcme = await register(admin, 'acme.test')
  providerOfBravo = await register(adminOfBravo, 'bravo.test')
})

afterAll(async () => {
  await server?.stop()
  await idp?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

beforeEach(async () => {
  tests += 1
  ip = `198.51.100.${tests}`
  for (const knob of Object.keys(idp.knobs)) delete idp.knobs[knob as keyof OidcKnobs]
  await superDb.delete(ssoFlow)
  await superDb.delete(session).where(isNotNull(session.ssoProviderId))
  await superDb.update(ssoProvider).set({ enabled: true, testedVersion: null, testedAt: null, testedBy: null })
})

async function seedAdmin(companyId: string, email: string): Promise<Actor> {
  const { id } = await seedPerson(superDb, { email, secondFactor: true })
  await seedMember(superDb, companyId, id, ['admin'])
  return { id, companyId, cookie: (await seedSession(superDb, id, 'password+totp')).cookie }
}

const call: Call = (method, url, options) => server.call(method, url, { ip, ...options })

const manage = (actor: Actor, method: string, path: string, body?: object) =>
  call(method, `/api/sso/providers${path}`, { cookie: actor.cookie, company: actor.companyId, body })

/** Adds the local provider to a company, without a domain. */
async function addProvider(actor: Actor): Promise<Provider> {
  const { issuer, clientId, clientSecret } = idp
  const added = await manage(actor, 'POST', '', { kind: 'oidc', name: 'Company SSO', issuer, clientId, clientSecret })
  expect(added.statusCode, added.body).toBe(201)
  return { id: added.json().id, companyId: actor.companyId }
}

/** Adds the local provider to a company, with a domain that the company proves to own. */
async function register(actor: Actor, domain: string): Promise<Provider> {
  const added = await addProvider(actor)
  await publishDomain(actor, added.id, domain)
  await verifyDomain(actor, added.id, domain)
  return added
}

async function publishDomain(actor: Actor, providerId: string, domain: string): Promise<void> {
  const { record } = (await manage(actor, 'POST', `/${providerId}/domains`, { domain })).json()
  txtRecords.set(record.name, [[record.value]])
}

async function verifyDomain(actor: Actor, providerId: string, domain: string): Promise<void> {
  const answer = await manage(actor, 'POST', `/${providerId}/verify-domain`, { domain })
  expect(answer.json()).toEqual({ verified: true })
}

const startPath = ({ companyId, id }: Provider) => `/api/sso/${companyId}/${id}/start`

const cookieIn = (answer: LightMyRequestResponse, name: string) => answer.cookies.find((cookie) => cookie.name === name)

/** The session that an answer gives to the browser. */
const sessionCookieIn = (answer: LightMyRequestResponse) => cookieIn(answer, SESSION_COOKIE)?.value

/** The `Cookie` header of the browser that started a sign-in, and the address that the provider sends it back to. */
async function authorize(started: LightMyRequestResponse): Promise<{ callbackUrl: string; flowCookie: string }> {
  expect(started.statusCode, started.body).toBe(200)
  const flowCookie = `${FLOW_COOKIE}=${cookieIn(started, FLOW_COOKIE)?.value}`
  const { pathname, search } = new URL(await idp.authorize(started.json().url))
  return { callbackUrl: pathname + search, flowCookie }
}

const startAndAuthorize = async (of: Provider, body: object = {}, on: Call = call) =>
  authorize(await on('POST', startPath(of), { ip, body }))

async function signInThrough(
  of: Provider,
  email?: string,
  options: { body?: object; on?: Call } = {},
): Promise<LightMyRequestResponse> {
  if (email !== undefined) idp.knobs.email = email
  const { body, on = call } = options
  const { callbackUrl, flowCookie } = await startAndAuthorize(of, body, on)
  return on('GET', callbackUrl, { ip, origin: null, headers: { cookie: flowCookie } })
}

/** Tests a provider as an administrator does. The provider vouches for `email`. */
async function testProvider(
  actor: Actor,
  email: string,
  beforeCallback: () => Promise<unknown> = async () => {},
): Promise<LightMyRequestResponse> {
  idp.knobs.email = email
  const { callbackUrl, flowCookie } = await authorize(await manage(actor, 'POST', `/${provider.id}/test`))
  await beforeCallback()
  return call('GET', callbackUrl, { headers: { cookie: flowCookie } })
}

const sessionCount = () => superDb.$count(session, isNotNull(session.ssoProviderId))

/** The address of a callback, as if the provider had sent the browser to the callback of another one. */
const atProvider = (callbackUrl: string, { companyId, id }: Provider) =>
  callbackUrl.replace(/^\/api\/sso\/[^/]+\/[^/]+/, `/api/sso/${companyId}/${id}`)

async function userOfIdentity(email: string): Promise<string | undefined> {
  const [identity] = await superDb
    .select({ userId: ssoIdentity.userId })
    .from(ssoIdentity)
    .where(and(eq(ssoIdentity.providerId, provider.id), eq(ssoIdentity.subject, `person:${email}`)))
  return identity?.userId
}

async function accountOf(email: string) {
  const [account] = await superDb.select().from(authUser).where(eq(authUser.emailNormalized, email))
  return account
}

async function isTested(): Promise<boolean> {
  const [row] = await superDb.select().from(ssoProvider).where(eq(ssoProvider.id, provider.id))
  return row?.testedVersion === row?.configVersion
}

test.each<[string, OidcKnobs, 303 | 403]>([
  ['a valid flow', {}, 303],
  ['an address that only the user-info endpoint gives', { email: null, userInfoEmail: 'new@acme.test' }, 303],
  ['a state that is not ours', { returnedState: 'forged' }, 403],
  ['an issuer parameter that differs', { returnedIssuer: 'https://evil.test' }, 403],
  ['another nonce in the ID token', { nonce: 'other' }, 403],
  ['an ID token for another audience', { audience: 'another-client' }, 403],
  ['an ID token from another issuer', { tokenIssuer: 'https://evil.test' }, 403],
  ['an expired ID token', { expiresAt: Math.floor(Date.now() / 1000) - 3600 }, 403],
  ['an ID token signed by another key', { signWith: 'other' }, 403],
  ['an ID token that is not signed', { signWith: 'none' }, 403],
  ['an address the provider says is unverified', { emailVerified: 'false' }, 403],
  [
    'an address the user-info endpoint says is unverified',
    { email: null, userInfoEmail: 'new@acme.test', emailVerified: false },
    403,
  ],
  [
    'an address of the user-info endpoint that the ID token says is unverified',
    { email: null, userInfoEmail: 'new@acme.test', emailVerified: false, emailVerifiedInTokenOnly: true },
    403,
  ],
  [
    'an address of the user-info endpoint that the ID token says is unverified, in text',
    { email: null, userInfoEmail: 'new@acme.test', emailVerified: 'false', emailVerifiedInTokenOnly: true },
    403,
  ],
])('OpenID Connect: %s', async (_name, knobs, status) => {
  Object.assign(idp.knobs, knobs)
  const answer = await signInThrough(provider)
  expect(answer.statusCode).toBe(status)
  expect([sessionCookieIn(answer) !== undefined, await sessionCount()]).toEqual(status === 303 ? [true, 1] : [false, 0])
})

test('a sign-in opens a session of the provider, and the browser forgets the flow', async () => {
  const answer = await signInThrough(provider)
  const found = await server.deps.sessions.find(sessionCookieIn(answer) ?? '')
  expect(found).toMatchObject({ method: 'oidc', ssoProviderId: provider.id, ssoCompanyId: acme.id })
  expect(cookieIn(answer, FLOW_COOKIE)).toMatchObject({ value: '', maxAge: 0, path: '/' })
})

test('the browser gets a cookie of ten minutes, and the database holds no secret of the flow', async () => {
  const started = await call('POST', startPath(provider), { body: {} })
  expect(started.headers['set-cookie']).toMatch(
    /^__Host-reimbear_sso=[\w-]{43}; Max-Age=600; Path=\/; HttpOnly; Secure; SameSite=Lax$/,
  )
  const address = new URL(started.json().url).searchParams
  expect(address.get('scope')).toBe('openid email profile')
  const [flow] = await superDb.select().from(ssoFlow)
  expect(flow?.stateHash).toEqual(hashToken(address.get('state') ?? ''))
  expect(flow?.browserHash).toEqual(hashToken(cookieIn(started, FLOW_COOKIE)?.value ?? ''))
  expect(flow?.pkceVerifierEncrypted).toMatch(/^v1\./)
  expect((flow?.expiresAt.getTime() ?? 0) - (flow?.createdAt.getTime() ?? 0)).toBe(600_000)
})

test('a callback in another browser, at another provider, or a second time, is refused', async () => {
  const { callbackUrl, flowCookie } = await startAndAuthorize(provider)
  const headers = { cookie: flowCookie }
  expect((await call('GET', callbackUrl)).statusCode).toBe(403)
  for (const other of [secondProviderOfAcme, providerOfBravo]) {
    expect((await call('GET', atProvider(callbackUrl, other), { headers })).statusCode).toBe(403)
  }
  expect((await call('GET', callbackUrl, { headers })).statusCode).toBe(303)
  expect((await call('GET', callbackUrl, { headers })).statusCode).toBe(403)
})

test('a sign-in that took more than ten minutes is refused', async () => {
  const { callbackUrl, flowCookie } = await startAndAuthorize(provider)
  await superDb.update(ssoFlow).set({ expiresAt: sql`now()` })
  expect((await call('GET', callbackUrl, { headers: { cookie: flowCookie } })).statusCode).toBe(403)
})

test('another site cannot start a sign-in', async () => {
  const answer = await call('POST', startPath(provider), { origin: 'https://evil.test', body: {} })
  expect([answer.statusCode, answer.headers['set-cookie'], await rawRows(superDb, 'auth.sso_flow')]).toEqual([
    403,
    undefined,
    [],
  ])
  expect((await call('GET', startPath(provider))).statusCode).toBe(404)
})

test('a sign-in starts only at an enabled provider with a verified domain, under its own company', async () => {
  const start = async (of: Provider) => {
    const answer = await call('POST', startPath(of), { body: {} })
    return [answer.statusCode, answer.json(), answer.headers['set-cookie']]
  }
  const notFound = [404, { code: 'NOT_FOUND' }, undefined]
  const withoutDomain = await addProvider(admin)
  await superDb.update(ssoProvider).set({ enabled: false }).where(eq(ssoProvider.id, secondProviderOfAcme.id))
  expect(await start(secondProviderOfAcme)).toEqual(notFound)
  expect(await start(withoutDomain)).toEqual(notFound)
  expect(await start({ id: provider.id, companyId: providerOfBravo.companyId })).toEqual(notFound)
  expect(await start({ id: randomUUID(), companyId: acme.id })).toEqual(notFound)
  await superDb.delete(ssoProvider).where(eq(ssoProvider.id, withoutDomain.id))
})

test('a provider that gives no usable answer starts nothing', async () => {
  idp.knobs.discoveryIssuer = 'https://evil.test'
  const answers = [
    await call('POST', startPath(provider), { body: {} }),
    await manage(admin, 'POST', `/${provider.id}/test`),
  ]
  for (const answer of answers) {
    expect([answer.statusCode, answer.json(), answer.headers['set-cookie']]).toEqual([
      422,
      { code: 'OIDC_DISCOVERY_FAILED' },
      undefined,
    ])
  }
  expect(await superDb.$count(ssoFlow)).toBe(0)
})

test('a provider switched off during a sign-in opens no session', async () => {
  const { callbackUrl, flowCookie } = await startAndAuthorize(provider)
  await superDb.execute(sql`update auth.sso_provider set enabled = false where id = ${provider.id}`)
  const answer = await call('GET', callbackUrl, { headers: { cookie: flowCookie } })
  expect([answer.statusCode, answer.body.includes('PROVIDER_CHANGED'), await sessionCount()]).toEqual([403, true, 0])
})

test('a sign-in that finishes while its provider is being switched off waits, and opens no session', async () => {
  const { callbackUrl, flowCookie } = await startAndAuthorize(provider)
  const { finishing } = await superDb.transaction(async (tx) => {
    await tx.update(ssoProvider).set({ enabled: false }).where(eq(ssoProvider.id, provider.id))
    const finishing = call('GET', callbackUrl, { headers: { cookie: flowCookie } })
    await untilWaiting(superDb, 1)
    return { finishing }
  })
  const answer = await finishing
  expect([answer.statusCode, answer.body.includes('PROVIDER_CHANGED'), await sessionCount()]).toEqual([403, true, 0])
})

test('a session of a provider ends when the provider is switched off', async () => {
  const cookie = `${SESSION_COOKIE}=${sessionCookieIn(await signInThrough(provider))}`
  expect((await call('GET', '/probe/session:any', { cookie })).statusCode).toBe(200)
  expect((await manage(admin, 'PATCH', `/${provider.id}`, { enabled: false })).statusCode).toBe(200)
  expect((await call('GET', '/probe/session:any', { cookie })).statusCode).toBe(401)
})

test('an existing account is linked only when its address is verified', async () => {
  expect((await signInThrough(provider, 'verified@acme.test')).statusCode).toBe(303)
  expect(await userOfIdentity('verified@acme.test')).toBe(verified.id)
  expect((await signInThrough(provider, 'unverified@acme.test')).statusCode).toBe(303)
  const userId = await userOfIdentity('unverified@acme.test')
  expect(userId).toBeDefined()
  expect(userId).not.toBe(unverified.id) // the stranger's account is gone, password included
  expect(await accountOf('unverified@acme.test')).toMatchObject({ id: userId, passwordHash: null })
})

test('someone who is refused gets no account', async () => {
  const answer = await signInThrough(provider, 'someone@elsewhere.test')
  expect([answer.statusCode, answer.body.includes('EMAIL_DOMAIN_NOT_ALLOWED')]).toEqual([403, true])
  expect(await accountOf('someone@elsewhere.test')).toBeUndefined()
})

test('a new person gets the language in which the sign-in was started', async () => {
  await signInThrough(provider, 'italian@acme.test', { body: { locale: 'it' } })
  await signInThrough(provider, 'unknown@acme.test')
  expect((await accountOf('italian@acme.test'))?.locale).toBe('it')
  expect((await accountOf('unknown@acme.test'))?.locale).toBe('fr')
  expect((await call('POST', startPath(provider), { body: { locale: 'es' } })).statusCode).toBe(400)
})

test.each([
  ['/members?page=2', '/members?page=2'],
  ['//evil.test', '/'],
  ['/\t/evil.test', '/'],
  ['/\\evil.test', '/'],
])('a sign-in that should return to %j ends on %s', async (returnTo, location) => {
  const answer = await signInThrough(provider, undefined, { body: { returnTo } })
  expect([answer.statusCode, answer.headers.location]).toEqual([303, location])
})

test('the providers of a domain are found once it is verified', async () => {
  const domain = 'acme-two.test'
  const discover = async (email: string) => {
    const answer = await call('POST', '/api/sso/discover', { body: { email } })
    return [answer.statusCode, answer.json()]
  }
  await publishDomain(admin, provider.id, domain)
  expect(await discover(`x@${domain}`)).toEqual([200, { providers: [] }])
  await verifyDomain(admin, provider.id, domain)
  const found = { companyId: acme.id, companyName: 'Acme', providerId: provider.id, name: 'Company SSO', kind: 'oidc' }
  expect(await discover(`x@${domain.toUpperCase()}`)).toEqual([200, { providers: [found] }])
  await superDb.update(ssoProvider).set({ enabled: false }).where(eq(ssoProvider.id, provider.id))
  expect(await discover(`x@${domain}`)).toEqual([200, { providers: [] }])
  expect(await discover('acme-two.test')).toEqual([400, { code: 'INVALID_REQUEST' }])
})

test('forty people of one office sign in through their provider at the same moment', async () => {
  const everyone = <T>(act: (index: number) => Promise<T>) =>
    Promise.all(Array.from({ length: 40 }, (_, index) => act(index)))
  const discovered = await everyone(() => call('POST', '/api/sso/discover', { body: { email: 'ada@acme.test' } }))
  expect(discovered.map(({ statusCode }) => statusCode)).toEqual(Array(40).fill(200))
  idp.knobs.email = 'verified@acme.test'
  const flows = await everyone(() => startAndAuthorize(provider))
  const back = await everyone((index) => {
    const { callbackUrl = '', flowCookie = '' } = flows[index] ?? {}
    return call('GET', callbackUrl, { origin: null, headers: { cookie: flowCookie } })
  })
  expect(back.map(({ statusCode }) => statusCode)).toEqual(Array(40).fill(303))
  expect(await sessionCount()).toBe(40)
})

test('whoever tries domains, providers or answers of a provider is limited, also at once', async () => {
  const nobody = { companyId: acme.id, id: randomUUID() }
  for (const [guess, answered] of [
    [(index: number) => call('POST', '/api/sso/discover', { body: { email: `x@domain-${index}.test` } }), 200],
    [() => call('POST', startPath(nobody), { body: {} }), 404],
    [() => call('GET', `/api/sso/${acme.id}/${provider.id}/oidc/callback?state=guess`), 403],
  ] as const) {
    const answers = await Promise.all(Array.from({ length: 50 }, (_, index) => guess(index)))
    const statuses = answers.map(({ statusCode }) => statusCode).sort()
    expect(statuses).toEqual([...Array(30).fill(answered), ...Array(20).fill(429)])
  }
})

test('a test that comes back as the administrator marks the provider tested, and signs nobody in', async () => {
  const before = await countEvents(superDb, acme.id, 'sso.provider-tested')
  const answer = await testProvider(admin, 'Ada@acme.test')
  expect([answer.statusCode, answer.headers.location]).toEqual([303, `/settings/sso?tested=${provider.id}`])
  expect([sessionCookieIn(answer), await sessionCount(), await userOfIdentity('Ada@acme.test')]).toEqual([
    undefined,
    0,
    undefined,
  ])
  const [row] = await superDb.select().from(ssoProvider).where(eq(ssoProvider.id, provider.id))
  expect(row).toMatchObject({ testedVersion: row?.configVersion, testedBy: admin.id, testedAt: expect.any(Date) })
  expect(await countEvents(superDb, acme.id, 'sso.provider-tested')).toBe(before + 1)
})

test('a test that comes back as someone else marks nothing and creates nobody', async () => {
  const answer = await testProvider(admin, 'stranger@acme.test')
  expect([answer.statusCode, answer.headers.location]).toEqual([303, '/settings/sso?test_error=ADDRESS_MISMATCH'])
  expect([await accountOf('stranger@acme.test'), await sessionCount(), await isTested()]).toEqual([undefined, 0, false])
})

test.each<[string, OidcKnobs, string]>([
  ['another nonce', { nonce: 'other' }, 'OIDC_REFUSED'],
  ['no address that can be read', { subject: 'ada' }, 'EMAIL_REQUIRED'],
  ['an address that it says is unverified', { emailVerified: false }, 'EMAIL_NOT_VERIFIED_BY_PROVIDER'],
])('a test at a provider that answers with %s tells the administrator', async (_name, knobs, code) => {
  Object.assign(idp.knobs, knobs)
  const answer = await testProvider(admin, code === 'EMAIL_REQUIRED' ? 'ada' : 'ada@acme.test')
  expect([answer.statusCode, answer.headers.location]).toEqual([303, `/settings/sso?test_error=${code}`])
  expect(await isTested()).toBe(false)
})

test('a test that was started before a change of the provider does not count', async () => {
  const answer = await testProvider(admin, 'ada@acme.test', () =>
    manage(admin, 'PATCH', `/${provider.id}`, { emailClaim: 'email' }),
  )
  expect(answer.headers.location).toBe('/settings/sso?test_error=PROVIDER_CHANGED')
  expect(await isTested()).toBe(false)
})

test('a test does not count when the person who started it no longer manages the settings', async () => {
  const other = await seedAdmin(acme.id, 'former@acme.test')
  const answer = await testProvider(other, 'former@acme.test', () =>
    superDb
      .update(membership)
      .set({ roles: ['employee'] })
      .where(eq(membership.userId, other.id)),
  )
  expect(answer.headers.location).toBe('/settings/sso?test_error=ADDRESS_MISMATCH')
  expect(await isTested()).toBe(false)
})

test('a test needs an enabled provider of the company', async () => {
  const start = async (actor: Actor) => (await manage(actor, 'POST', `/${provider.id}/test`)).statusCode
  expect(await start(adminOfBravo)).toBe(404)
  await superDb.update(ssoProvider).set({ enabled: false }).where(eq(ssoProvider.id, provider.id))
  expect(await start(admin)).toBe(404)
})

test('tests count among the requests that a company makes to its providers', async () => {
  const { companyId, id } = providerOfBravo
  const useUp = async () => {
    for (let count = 1; count <= 21; count++) await countOutbound(server.deps, companyId)
  }
  await expect(useUp()).rejects.toMatchObject({ statusCode: 429, code: 'RATE_LIMITED' })
  const answer = await manage(adminOfBravo, 'POST', `/${id}/test`)
  expect([answer.statusCode, answer.json()]).toEqual([429, { code: 'RATE_LIMITED', retryAfter: expect.any(Number) }])
})

test('a refusal is a page that leads back to the sign-in page', async () => {
  const callback = `/api/sso/${acme.id}/${provider.id}/oidc/callback`
  const expectPage = (answer: LightMyRequestResponse, statusCode: number, code: string, wait = '') => {
    expect([answer.statusCode, answer.headers['content-type']]).toEqual([statusCode, 'text/html; charset=utf-8'])
    expect(answer.body).toContain(`<meta http-equiv="refresh" content="0; url=/sign-in?sso_error=${code}${wait}">`)
    expect(answer.body).toContain(`<a href="/sign-in?sso_error=${code}${wait}">`)
    expect(answer.headers['set-cookie']).toBeUndefined()
  }
  expectPage(await call('GET', callback), 403, 'OIDC_REFUSED')
  for (const id of ['not-an-id', `urn:uuid:${provider.id}`]) {
    expectPage(await call('GET', callback.replace(provider.id, id)), 400, 'OIDC_REFUSED')
  }
  let answer = await call('GET', callback)
  while (answer.statusCode === 403) answer = await call('GET', callback)
  const wait = Number(answer.headers['retry-after'])
  expect(wait).toBeGreaterThan(0)
  expectPage(answer, 429, 'RATE_LIMITED', `&amp;retry_after=${wait}`)
})

/** Starts another server on the same data, and keeps what it logs. */
async function startLoggedServer() {
  const lines: string[] = []
  const logStream = new Writable({
    write(chunk, _encoding, done) {
      lines.push(String(chunk))
      done()
    },
  })
  const env = { SSO_PRIVATE_ORIGINS: idp.issuer, LOG_LEVEL: 'trace' }
  const { call: on, stop } = await startTestServer(database, { env, build: { logStream } })
  return { on, stop, log: () => lines.join('') }
}

test('an error of the library is logged by its code, without a token, a code or an address', async () => {
  const { on, stop, log } = await startLoggedServer()
  try {
    idp.knobs.audience = 'another-client'
    const { callbackUrl, flowCookie } = await startAndAuthorize(provider, {}, on)
    const answer = await on('GET', callbackUrl, { ip, headers: { cookie: flowCookie } })
    expect(answer.statusCode).toBe(403)
    expect(log()).toContain(`"code":"OAUTH_JWT_CLAIM_COMPARISON_FAILED"`)
    expect(log()).toContain(`"providerId":"${provider.id}"`)
    const { searchParams } = new URL(callbackUrl, publicUrl)
    const secrets = [searchParams.get('code'), searchParams.get('state'), flowCookie.split('=')[1], idp.clientSecret]
    for (const secret of [...secrets, 'eyJ', 'new@acme.test']) expect(log()).not.toContain(secret)
  } finally {
    await stop()
  }
})

test('an unexpected error at the callback is answered and logged by the server', async () => {
  // Its client secret cannot be read.
  const { id } = await seedProvider(superDb, acme.id, { kind: 'oidc' })
  const { on, stop, log } = await startLoggedServer()
  try {
    const answer = await on('GET', `/api/sso/${acme.id}/${id}/oidc/callback`, { ip })
    expect([answer.statusCode, answer.json().code]).toEqual([500, 'SERVER_ERROR'])
    expect(log()).toContain('The stored secret has an unknown format')
  } finally {
    await stop()
    await superDb.delete(ssoProvider).where(eq(ssoProvider.id, id))
  }
})
