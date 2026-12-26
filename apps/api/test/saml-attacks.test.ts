import { Writable } from 'node:stream'
import { eq, isNotNull, sql } from 'drizzle-orm'
import type { LightMyRequestResponse } from 'fastify'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { flowCookieName, sessionCookieName } from '../src/auth/cookies.ts'
import { authUser, session, ssoAssertionSeen, ssoFlow, ssoProvider } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { seedCompany, seedMember, seedPerson, seedProvider, seedSession } from './support/identity.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { createFakeIdp, type FakeIdp, requestIdOf, type SamlResponseOptions } from './support/saml-idp.ts'
import { type Call, startTestServer } from './support/server.ts'
import { valid } from './valid-env.ts'

/** Two companies, A and B. `B2` is a second provider of B, and `A-response` one of A that signs the response. */
type ProviderName = 'A' | 'A-response' | 'B' | 'B2'
type Provider = { id: string; companyId: string; idp: FakeIdp }

/** What a response differs in from a valid one for A, and what is done around it. */
type Scenario = SamlResponseOptions & {
  /** The provider that the response is made for. */
  provider?: ProviderName
  /** Where the sign-in is started, if not at `provider`. */
  startAt?: ProviderName
  /** Whose identity provider signs, if not that of `provider`. */
  idp?: ProviderName
  postTo?: ProviderName
  audience?: string
  audienceOf?: ProviderName
  recipientOf?: ProviderName
  inResponseTo?: string | null
  replay?: 'same-response' | 'same-assertion-id'
  cookie?: 'none'
  /** The form field, in place of a response. */
  raw?: string
}

const publicUrl = new URL(valid.PUBLIC_URL)
const FLOW_COOKIE = flowCookieName(publicUrl)
const SESSION_COOKIE = sessionCookieName(publicUrl)

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let providers: Record<ProviderName, Provider>
let provider: Provider
let admin: { id: string; cookie: string }

/** Each test has a client address of its own, because the public routes count the requests of each. */
let ip = '198.51.100.0'
let tests = 0

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database)
  // Both have one name, so that only their keys tell them apart.
  const [idpA, idpB] = [createFakeIdp(), createFakeIdp()]
  const [a, b] = [await seedCompany(superDb), await seedCompany(superDb, { name: 'Bravo' })]
  admin = await seedAdmin(a.id, 'ada@acme.test')
  await seedAdmin(b.id, 'bob@bravo.test')
  providers = {
    A: await addProvider(a.id, idpA),
    'A-response': await addProvider(a.id, idpA, 'response'),
    B: await addProvider(b.id, idpB),
    B2: await addProvider(b.id, idpA),
  }
  provider = providers.A
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

beforeEach(async () => {
  tests += 1
  ip = `198.51.100.${tests}`
  await superDb.delete(ssoFlow)
  await superDb.delete(ssoAssertionSeen)
  await superDb.delete(session).where(isNotNull(session.ssoProviderId))
  await superDb.update(ssoProvider).set({ enabled: true, samlEmailAttribute: null, samlNameAttribute: null })
})

async function seedAdmin(companyId: string, email: string): Promise<{ id: string; cookie: string }> {
  const { id } = await seedPerson(superDb, { email, secondFactor: true })
  await seedMember(superDb, companyId, id, ['admin'])
  return { id, cookie: (await seedSession(superDb, id, 'password+totp')).cookie }
}

/** Every provider serves the same domain, so that no refusal is owed to the address of the person. */
async function addProvider(
  companyId: string,
  idp: FakeIdp,
  samlRequireSigned: 'assertion' | 'response' = 'assertion',
): Promise<Provider> {
  const { id } = await seedProvider(superDb, companyId, { verifiedDomain: 'acme.test' })
  await superDb
    .update(ssoProvider)
    .set({
      samlIdpEntityId: idp.entityId,
      samlSsoUrl: idp.ssoUrl,
      samlCertificates: [idp.certificate],
      samlRequireSigned,
    })
    .where(eq(ssoProvider.id, id))
  return { id, companyId, idp }
}

const call: Call = (method, url, options) => server.call(method, url, { ip, ...options })

const pathOf = ({ companyId, id }: Provider) => `/api/sso/${companyId}/${id}`
const acsUrlOf = (of: Provider) => `${publicUrl.origin}${pathOf(of)}/saml/acs`
const entityIdOf = (of: Provider) => `${publicUrl.origin}${pathOf(of)}/saml/metadata`

const cookieIn = (answer: LightMyRequestResponse, name: string) => answer.cookies.find((cookie) => cookie.name === name)

/** The session that an answer gives to the browser. */
const sessionCookieIn = (answer: LightMyRequestResponse) => cookieIn(answer, SESSION_COOKIE)?.value

/** What a browser holds after a sign-in was started: the id of the request, and the `Cookie` header. */
function startedIn(answer: LightMyRequestResponse): { requestId: string; cookie: string } {
  expect(answer.statusCode, answer.body).toBe(200)
  return {
    requestId: requestIdOf(answer.json().url),
    cookie: `${FLOW_COOKIE}=${cookieIn(answer, FLOW_COOKIE)?.value}`,
  }
}

const start = async (of: Provider, on: Call = call) =>
  startedIn(await on('POST', `${pathOf(of)}/start`, { ip, body: {} }))

/** Posts the form of an identity provider, as a browser does from the page of that provider. */
const postSaml = (
  body: string,
  cookie?: string,
  { to = provider, on = call }: { to?: Provider; on?: Call } = {},
): Promise<LightMyRequestResponse> =>
  on('POST', `${pathOf(to)}/saml/acs`, {
    ip,
    cookie,
    origin: 'https://idp.acme.test',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ SAMLResponse: body, RelayState: 'ignored' }).toString(),
  })

/** Starts a sign-in at A, and makes the response of its identity provider. */
async function validResponse(
  options: SamlResponseOptions = {},
  on: Call = call,
): Promise<{ body: string; cookie: string }> {
  const { requestId, cookie } = await start(provider, on)
  const request = { requestId, acsUrl: acsUrlOf(provider), audience: entityIdOf(provider) }
  return { body: provider.idp.respond(request, options), cookie }
}

async function runScenario(scenario: Scenario): Promise<LightMyRequestResponse> {
  const { provider: name = 'A', startAt, idp, postTo, audience, audienceOf, recipientOf, ...others } = scenario
  const { inResponseTo, replay, cookie: cookieSent, raw, ...options } = others
  const madeFor = providers[name]
  const to = providers[postTo ?? name]

  const deliver = async (response: SamlResponseOptions) => {
    const { requestId, cookie } = await start(providers[startAt ?? name])
    const request = {
      requestId: inResponseTo === undefined ? requestId : inResponseTo,
      acsUrl: acsUrlOf(madeFor),
      audience: audience ?? entityIdOf(providers[audienceOf ?? name]),
    }
    const recipient = recipientOf ? { recipient: acsUrlOf(providers[recipientOf]) } : {}
    const body = raw ?? providers[idp ?? name].idp.respond(request, { ...response, ...recipient })
    const send = () => postSaml(body, cookieSent === 'none' ? undefined : cookie, { to })
    return { send, answer: await send() }
  }
  if (!replay) return (await deliver(options)).answer

  // The first delivery opens a session, which is taken away: what is left belongs to the second one.
  const first = await deliver({ ...options, assertionId: '_replayed' })
  expect(first.answer.statusCode).toBe(303)
  await superDb.delete(session).where(isNotNull(session.ssoProviderId))
  return replay === 'same-response' ? first.send() : (await deliver({ ...options, assertionId: '_replayed' })).answer
}

const sessionCount = () => superDb.$count(session, isNotNull(session.ssoProviderId))
const userCount = (email: string) => superDb.$count(authUser, eq(authUser.emailNormalized, email))

async function nameOf(email: string): Promise<string | undefined> {
  const [person] = await superDb.select().from(authUser).where(eq(authUser.emailNormalized, email))
  return person?.name
}

const accepted = { status: 303, session: true }
const refused = { status: 403, session: false }

test.each<[string, Scenario, typeof accepted | typeof refused]>([
  ['valid, assertion signed', {}, accepted],
  ['valid, both signed', { sign: 'both' }, accepted],
  ['valid, response signed only, for a provider that asks for the assertion', { sign: 'response' }, refused],
  [
    'valid, response signed only, for a provider set to accept it',
    { sign: 'response', provider: 'A-response' },
    accepted,
  ],
  ['1 unsigned', { sign: 'none' }, refused],
  ['2 signed by another key', { key: 'other' }, refused],
  ['3 expired three minutes ago', { expiresInSeconds: -180 }, refused],
  ['3b expired one minute ago, inside the allowed skew', { expiresInSeconds: -60 }, accepted],
  ['4a without timestamps on Conditions', { conditions: 'no-timestamps' }, refused],
  ['4b without any timestamp', { conditions: 'no-timestamps', confirmationTimestamps: false }, refused],
  ['5 wrong audience', { audience: 'https://other.example/metadata' }, refused],
  ['6 replayed: the same response a second time', { replay: 'same-response' }, refused],
  ['6b replayed: the same assertion id under a new request', { replay: 'same-assertion-id' }, refused],
  ['7 unsolicited, no InResponseTo', { inResponseTo: null }, refused],
  ['7b answers a request we never issued', { inResponseTo: '_0000000000000000' }, refused],
  ['8a wrapping: forged assertion before the signed one', { tamper: 'forged-assertion-first' }, refused],
  ['8b wrapping: signed assertion moved into Extensions', { tamper: 'signed-assertion-in-extensions' }, refused],
  ['8c wrapping: forged assertion with the signed id', { tamper: 'forged-assertion-same-id' }, refused],
  ['8d wrapping: signed response inside a forged one', { tamper: 'signed-response-inside-forged' }, refused],
  ['8e address changed after signing', { tamper: 'address-changed' }, refused],
  ['9a SHA-1 signature on the assertion', { signatureAlgorithm: 'sha1', digestAlgorithm: 'sha1' }, refused],
  [
    '9b SHA-1 signature on the response',
    { sign: 'both', signatureAlgorithm: 'sha1', digestAlgorithm: 'sha1' },
    refused,
  ],
  ['9c SHA-256 signature over a SHA-1 digest', { digestAlgorithm: 'sha1' }, refused],
  [
    '9d SHA-1 written with character references',
    { signatureAlgorithm: 'sha1', algorithmAsCharacterReference: true },
    refused,
  ],
  ["10a another company's key posted to A", { idp: 'B' }, refused],
  ['10b valid response for A posted to B', { postTo: 'B' }, refused],
  ['10c valid response for A posted to B2, which shares the key', { postTo: 'B2' }, refused],
  ['10d response made for B2 answering a request started at A', { idp: 'B2', audienceOf: 'B2' }, refused],
  ['10e right audience, recipient of another provider', { recipientOf: 'B2' }, refused],
  ['10f request started at B2, assertion made for A', { startAt: 'B2', audienceOf: 'A', idp: 'A' }, refused],
  ['a response posted from another browser', { cookie: 'none' }, refused],
  ['a body that is not base64 XML', { raw: 'not-xml' }, { status: 400, session: false }],
  [
    'an address written with an entity that the document declares',
    { tamper: 'entity-in-address' },
    { status: 400, session: false },
  ],
  [
    'a request id that no database can read',
    { raw: Buffer.from('<Response InResponseTo="&#0;"/>').toString('base64') },
    refused,
  ],
])('%s', async (_name, scenario, expected) => {
  const answer = await runScenario(scenario)
  expect({ status: answer.statusCode, session: sessionCookieIn(answer) !== undefined }).toEqual(expected)
  expect(await sessionCount()).toBe(expected.session ? 1 : 0)
  // Nothing but the checks of the response refuses it: not the rules about accounts, for one.
  expect(answer.body.includes('sso_error=SAML_REFUSED')).toBe(!expected.session)
})

test('a comment inside the signed address does not shorten it', async () => {
  const answer = await runScenario({ email: 'admin@acme.test.evil.test', tamper: 'comment-in-address' })
  expect([answer.statusCode, answer.body.includes('EMAIL_DOMAIN_NOT_ALLOWED')]).toEqual([403, true])
  expect(await userCount('admin@acme.test')).toBe(0)
})

test('a response larger than the limit is refused before it is parsed, and a form is accepted nowhere else', async () => {
  expect((await postSaml('A'.repeat(350_001))).statusCode).toBe(403)
  expect((await postSaml('A'.repeat(600_000))).statusCode).toBe(413)
  const form = { 'content-type': 'application/x-www-form-urlencoded' }
  expect((await call('POST', '/api/sso/discover', { headers: form, body: 'email=a' })).statusCode).toBe(415)
})

test('a response with more in it than a person has groups is refused, for a sign-in that was started', async () => {
  const { body, cookie } = await validResponse()
  const groups = '<saml:AttributeValue>CN=Group,OU=Groups,DC=acme,DC=test</saml:AttributeValue>'.repeat(1_100)
  const changed = Buffer.from(body, 'base64').toString().replace('</saml:Attribute>', `${groups}</saml:Attribute>`)
  const answer = await postSaml(Buffer.from(changed).toString('base64'), cookie)
  expect([answer.statusCode, answer.body.includes('sso_error=SAML_REFUSED')]).toEqual([403, true])
})

test('a signature with more transforms than SAML allows is refused, for a sign-in that was started', async () => {
  const { body, cookie } = await validResponse()
  const transform = '<ds:Transform Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/>'
  const changed = Buffer.from(body, 'base64').toString().replace('</ds:Transforms>', `${transform}</ds:Transforms>`)
  const answer = await postSaml(Buffer.from(changed).toString('base64'), cookie)
  expect([answer.statusCode, answer.body.includes('sso_error=SAML_REFUSED')]).toEqual([403, true])
})

test('a provider switched off during a sign-in opens no session', async () => {
  const { body, cookie } = await validResponse()
  await superDb.execute(sql`update auth.sso_provider set enabled = false where id = ${provider.id}`)
  const answer = await postSaml(body, cookie)
  expect([answer.statusCode, answer.body.includes('PROVIDER_CHANGED'), await sessionCount()]).toEqual([403, true, 0])
})

test('ten deliveries of one response at once open one session', async () => {
  const { body, cookie } = await validResponse()
  const answers = await Promise.all(Array.from({ length: 10 }, () => postSaml(body, cookie)))
  expect(answers.filter((answer) => answer.statusCode === 303)).toHaveLength(1)
  expect(await sessionCount()).toBe(1)
})

test('a response of one provider does not use up the request of another', async () => {
  const { B2 } = providers
  const { requestId, cookie } = await start(B2)
  const responseFor = (of: Provider) => of.idp.respond({ requestId, acsUrl: acsUrlOf(of), audience: entityIdOf(of) })
  expect((await postSaml(responseFor(provider), cookie)).statusCode).toBe(403)
  expect((await postSaml(responseFor(B2), cookie, { to: B2 })).statusCode).toBe(303)
})

test('a sign-in that took more than ten minutes is refused', async () => {
  const { body, cookie } = await validResponse()
  await superDb.update(ssoFlow).set({ expiresAt: sql`now()` })
  expect((await postSaml(body, cookie)).statusCode).toBe(403)
})

test('a sign-in opens a session of the provider, and the browser forgets the flow', async () => {
  const { body, cookie } = await validResponse()
  const answer = await postSaml(body, cookie)
  expect(answer.headers.location).toBe('/')
  const found = await server.deps.sessions.find(sessionCookieIn(answer) ?? '')
  expect(found).toMatchObject({ method: 'saml', ssoProviderId: provider.id, ssoCompanyId: provider.companyId })
  expect(cookieIn(answer, FLOW_COOKIE)).toMatchObject({ value: '', maxAge: 0 })
})

test('the cookie of the flow comes back with a form of another site', async () => {
  const answer = await call('POST', `${pathOf(provider)}/start`, { body: {} })
  expect(answer.headers['set-cookie']).toMatch(
    /^__Host-reimbear_sso=[\w-]{43}; Max-Age=600; Path=\/; HttpOnly; Secure; SameSite=None$/,
  )
  const { origin, pathname } = new URL(answer.json().url)
  expect(origin + pathname).toBe(provider.idp.ssoUrl)
  expect(requestIdOf(answer.json().url)).toMatch(/^_[0-9a-f]{32}$/)
})

test('the address and the name are read from the attributes that the provider is set to use', async () => {
  const signIn = async (email: string, nameId: string) => {
    const { body, cookie } = await validResponse({ email, nameId })
    return (await postSaml(body, cookie)).statusCode
  }
  expect(await signIn('attribute@acme.test', 'employee-1')).toBe(303)
  expect(await nameOf('attribute@acme.test')).toBe('New Person')

  // `givenName` holds no address. An attribute that is not there leaves the name id, when that is an address.
  await superDb.update(ssoProvider).set({ samlEmailAttribute: 'absent', samlNameAttribute: 'surname' })
  expect(await signIn('unread@acme.test', 'name-id@acme.test')).toBe(303)
  expect(await nameOf('name-id@acme.test')).toBe('Person')
  expect(await signIn('unread@acme.test', 'employee-2')).toBe(403)
  await superDb.update(ssoProvider).set({ samlEmailAttribute: 'givenName' })
  expect(await signIn('unread@acme.test', 'other@acme.test')).toBe(403)
  expect(await userCount('unread@acme.test')).toBe(0)
})

test('a test that comes back as the administrator marks the provider tested, and signs nobody in', async () => {
  const started = await call('POST', `/api/sso/providers/${provider.id}/test`, {
    cookie: admin.cookie,
    company: provider.companyId,
  })
  const { requestId, cookie } = startedIn(started)
  const request = { requestId, acsUrl: acsUrlOf(provider), audience: entityIdOf(provider) }
  const answer = await postSaml(provider.idp.respond(request, { email: 'ada@acme.test' }), cookie)
  expect([answer.statusCode, answer.headers.location]).toEqual([303, `/settings/sso?tested=${provider.id}`])
  expect([sessionCookieIn(answer), await sessionCount()]).toEqual([undefined, 0])
  const [row] = await superDb.select().from(ssoProvider).where(eq(ssoProvider.id, provider.id))
  expect(row).toMatchObject({ testedVersion: row?.configVersion, testedBy: admin.id })
})

test('the metadata names the service that the provider sends its responses to', async () => {
  const answer = await call('GET', new URL(entityIdOf(provider)).pathname, { origin: null })
  expect([answer.statusCode, answer.headers['content-type']]).toEqual([200, 'application/samlmetadata+xml'])
  expect(answer.body).toContain(`entityID="${entityIdOf(provider)}"`)
  expect(answer.body).toContain(`Location="${acsUrlOf(provider)}"`)
  expect(answer.body).toContain('WantAssertionsSigned="true"')
})

test('the SAML routes know only the SAML providers of the company of the address', async () => {
  const { id } = await seedProvider(superDb, provider.companyId, { kind: 'oidc' })
  const strangers = [
    { ...provider, id },
    { ...provider, companyId: providers.B.companyId },
  ]
  for (const to of strangers) {
    const metadata = await call('GET', `${pathOf(to)}/saml/metadata`)
    expect([metadata.statusCode, metadata.json()]).toEqual([404, { code: 'NOT_FOUND' }])
    const { body, cookie } = await validResponse()
    expect((await postSaml(body, cookie, { to })).statusCode).toBe(403)
  }
  await superDb.delete(ssoProvider).where(eq(ssoProvider.id, id))
})

test('a request that is not well formed, or one too many, is answered with a page', async () => {
  const headers = { 'content-type': 'application/x-www-form-urlencoded' }
  const post = (path: string, body: string) => call('POST', path, { origin: null, headers, body })
  const path = `${pathOf(provider)}/saml/acs`
  for (const answer of [
    await post(path, 'RelayState=x'),
    await post(path.replace(provider.id, 'x'), 'SAMLResponse=x'),
  ]) {
    expect([answer.statusCode, answer.headers['content-type']]).toEqual([400, 'text/html; charset=utf-8'])
    expect(answer.body).toContain('/sign-in?sso_error=SAML_REFUSED')
  }
  let answer = await post(path, 'RelayState=x')
  while (answer.statusCode === 400) answer = await post(path, 'RelayState=x')
  expect([answer.statusCode, answer.body.includes('sso_error=RATE_LIMITED')]).toEqual([429, true])
})

test('a refusal is logged by its reason, without the response or an address', async () => {
  const lines: string[] = []
  const logStream = new Writable({
    write(chunk, _encoding, done) {
      lines.push(String(chunk))
      done()
    },
  })
  const { call: on, stop } = await startTestServer(database, { env: { LOG_LEVEL: 'trace' }, build: { logStream } })
  try {
    const refusals: [SamlResponseOptions, string][] = [
      [{ key: 'other' }, 'signature'],
      [{ digestAlgorithm: 'sha1' }, 'algorithm_not_allowed'],
      [{ conditions: 'no-timestamps' }, 'validity_missing'],
      [{ recipient: 'https://other.example' }, 'recipient_mismatch'],
    ]
    for (const [options, reason] of refusals) {
      const { body, cookie } = await validResponse(options, on)
      expect((await postSaml(body, cookie, { on })).statusCode).toBe(403)
      expect(lines.join('')).toContain(`"code":"${reason}","providerId":"${provider.id}"`)
      for (const secret of [body.slice(0, 40), cookie.split('=')[1], 'new@acme.test']) {
        expect(lines.join('')).not.toContain(secret)
      }
    }
  } finally {
    await stop()
  }
})
