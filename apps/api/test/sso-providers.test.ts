import { randomUUID, X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { text as readText } from 'node:stream/consumers'
import { and, eq, sql } from 'drizzle-orm'
import { generate } from 'selfsigned'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { isMultiTenantIssuer } from '../src/auth/sso/oidc.ts'
import { clientSecretOf, loadProvider } from '../src/auth/sso/providers.ts'
import { membership, ssoDomain, ssoFlow, ssoIdentity, ssoProvider } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { lockCompany, withCompany } from '../src/db/with-company.ts'
import type { EmailTemplate } from '../src/jobs/email.ts'
import {
  queuedTo as readQueuedTo,
  requireSso,
  seedCompany,
  seedMember,
  seedPerson,
  seedSession,
} from './support/identity.ts'
import { untilWaiting } from './support/locks.ts'
import { startOidcIdp } from './support/oidc-idp.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { rawRows, actionsOf as readActionsOf } from './support/rows.ts'
import { createFakeIdp } from './support/saml-idp.ts'
import { startTestServer } from './support/server.ts'

type Actor = { id: string; email: string; cookie: string; companyId: string }

const certificates = Array.from({ length: 4 }, () => createFakeIdp().certificate) as [string, string, string, string]
const samlProvider = {
  kind: 'saml',
  name: 'Acme SAML',
  idpEntityId: 'https://idp.acme.test/metadata',
  ssoUrl: 'https://idp.acme.test/sso',
  certificates: [certificates[0]],
}

/** What the DNS answers. A name that is not there has no record. */
const txtRecords = new Map<string, string[][]>()

/** How the token endpoint of `tokenServer` answers. */
let tokenAnswer: { status: number; body: string; headers?: Record<string, string> }

/** What happens while the server waits for `tokenServer` or for the DNS. */
let meanwhile: { discovery?: () => Promise<unknown>; token?: () => Promise<unknown>; dns?: () => Promise<unknown> }

/** What `tokenServer` was asked: the path, and the client secret if one was sent. */
let asked: { path: string; secret: string | null }[]

let database: TestDatabase
let superDb: Db
let idp: Awaited<ReturnType<typeof startOidcIdp>>
/** Serves an issuer at every path. */
let tokenServer: Server
let tokenIssuer: string
let server: Awaited<ReturnType<typeof startTestServer>>
let acme: { id: string }
let admin: Actor
let employee: Actor
let adminOfBravo: Actor
/** A provider of Acme that uses OpenID Connect. */
let provider: { id: string }

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  idp = await startOidcIdp()
  tokenServer = createServer(async (request, response) => {
    const path = request.url ?? ''
    const body = await readText(request)
    asked.push({ path, secret: new URLSearchParams(body).get('client_secret') })
    if (request.method === 'POST') {
      await meanwhile.token?.()
      response.writeHead(tokenAnswer.status, { 'content-type': 'application/json', ...tokenAnswer.headers })
      response.end(tokenAnswer.body)
      return
    }
    await meanwhile.discovery?.()
    const issuer = `${tokenIssuer}${path.replace('/.well-known/openid-configuration', '')}`
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ issuer, token_endpoint: `${issuer}/token` }))
  })
  tokenServer.listen(0, '127.0.0.1')
  await once(tokenServer, 'listening')
  tokenIssuer = `http://127.0.0.1:${(tokenServer.address() as AddressInfo).port}`
  server = await startTestServer(database, {
    env: { SSO_PRIVATE_ORIGINS: `${idp.issuer},${tokenIssuer}` },
    build: {
      resolveTxt: async (name) => {
        await meanwhile.dns?.()
        const records = txtRecords.get(name)
        if (!records) throw Object.assign(new Error('No record'), { code: 'ENOTFOUND' })
        return records
      },
      lookup: async (hostname) => {
        if (hostname === 'intranet.acme.test') return [{ address: '10.0.0.1', family: 4 }]
        throw Object.assign(new Error('No address'), { code: 'ENOTFOUND' })
      },
    },
  })
})

afterAll(async () => {
  await server?.stop()
  await idp?.stop()
  tokenServer?.close()
  tokenServer?.closeAllConnections()
  await superDb?.$client.end()
  await database?.drop()
})

beforeEach(async () => {
  await superDb.execute('truncate auth."user", auth.company, auth.outbox cascade')
  txtRecords.clear()
  tokenAnswer = { status: 400, body: JSON.stringify({ error: 'invalid_grant' }) }
  meanwhile = {}
  asked = []
  for (const knob of Object.keys(idp.knobs)) delete idp.knobs[knob as keyof typeof idp.knobs]
  acme = await seedCompany(superDb)
  const bravo = await seedCompany(superDb, { name: 'Bravo' })
  admin = await seedActor(acme.id, 'ada@acme.test', 'admin')
  employee = await seedActor(acme.id, 'eve@acme.test', 'employee')
  adminOfBravo = await seedActor(bravo.id, 'bob@bravo.test', 'admin')
  provider = await register(admin, oidcProvider())
})

/** Adds a member who signed in with a password and a second factor. An administrator has emergency access. */
async function seedActor(companyId: string, email: string, role: 'admin' | 'employee'): Promise<Actor> {
  const { id } = await seedPerson(superDb, { email, secondFactor: true })
  await seedMember(superDb, companyId, id, [role], { emergencyAccess: role === 'admin' })
  return { id, email, companyId, cookie: (await seedSession(superDb, id, 'password+totp')).cookie }
}

const send = (actor: Actor, method: string, path: string, body?: object) =>
  server.call(method, `/api/sso/providers${path}`, { cookie: actor.cookie, company: actor.companyId, body })

const oidcProvider = (changes: object = {}) => ({
  kind: 'oidc',
  name: 'Acme SSO',
  issuer: idp.issuer,
  clientId: idp.clientId,
  clientSecret: idp.clientSecret,
  ...changes,
})

async function register(actor: Actor, body: object): Promise<{ id: string }> {
  const answer = await send(actor, 'POST', '', body)
  expect(answer.statusCode, answer.body).toBe(201)
  return answer.json()
}

async function listed(actor: Actor, providerId: string) {
  const { providers } = (await send(actor, 'GET', '')).json()
  return providers.find(({ id }: { id: string }) => id === providerId)
}

const queuedTo = (template: EmailTemplate) => readQueuedTo(superDb, template)
const actionsOf = (companyId: string) => readActionsOf(superDb, companyId)

/** What a test of the provider that succeeds leaves behind. */
const markTested = (providerId: string) =>
  superDb
    .update(ssoProvider)
    .set({ testedVersion: sql`${ssoProvider.configVersion}`, testedAt: sql`now()` })
    .where(eq(ssoProvider.id, providerId))

/** Adds a domain to a provider and publishes its record. */
async function addDomain(actor: Actor, providerId: string, domain: string): Promise<{ id: string }> {
  const answer = await send(actor, 'POST', `/${providerId}/domains`, { domain })
  expect(answer.statusCode, answer.body).toBe(201)
  const { id, record } = answer.json()
  txtRecords.set(record.name, [[record.value]])
  return { id }
}

async function addVerifiedDomain(actor: Actor, providerId: string, domain: string): Promise<{ id: string }> {
  const added = await addDomain(actor, providerId, domain)
  expect((await send(actor, 'POST', `/${providerId}/verify-domain`, { domain })).json()).toEqual({ verified: true })
  return added
}

/** Opens a session through a provider, and starts another sign-in there. */
async function signInThrough(providerId: string): Promise<{ isOpen: () => Promise<boolean> }> {
  const { cookie } = await seedSession(superDb, employee.id, 'oidc', { sso: { providerId, companyId: acme.id } })
  await superDb.insert(ssoFlow).values({
    providerId,
    purpose: 'sign-in',
    configVersion: 1,
    browserHash: Buffer.alloc(32),
    returnTo: '/',
    expiresAt: new Date(Date.now() + 600_000),
  })
  const token = cookie.slice(cookie.indexOf('=') + 1)
  return { isOpen: async () => (await server.deps.sessions.find(token)) !== null }
}

const openFlows = () => superDb.$count(ssoFlow, sql`${ssoFlow.consumedAt} is null`)

test('client secrets are not readable in the database, nor in any answer', async () => {
  const answers = [await send(admin, 'GET', ''), await send(admin, 'PATCH', `/${provider.id}`, { name: 'Renamed' })]
  const stored = await rawRows(superDb, 'auth.sso_provider')
  expect(JSON.stringify([stored, answers.map((answer) => answer.json())])).not.toContain(idp.clientSecret)
  const secret = await withCompany(server.deps.authDb, acme.id, async (tx) => {
    const row = await loadProvider(tx, provider.id)
    if (!row) throw new Error('The provider was not found')
    return clientSecretOf(tx, server.deps, row)
  })
  expect(secret).toBe(idp.clientSecret)
})

test('a provider is managed by an administrator of its company only, and a change clears its test', async () => {
  const patch = (actor: Actor, body: object) => send(actor, 'PATCH', `/${provider.id}`, body)
  expect((await send(employee, 'POST', '', samlProvider)).statusCode).toBe(403)
  expect((await patch(adminOfBravo, { name: 'Taken' })).statusCode).toBe(404)
  expect((await send(adminOfBravo, 'DELETE', `/${provider.id}`)).statusCode).toBe(404)
  await markTested(provider.id)
  expect((await patch(admin, { name: 'Renamed', autoProvision: false })).json()).toMatchObject({
    name: 'Renamed',
    autoProvision: false,
    tested: true,
  })
  const before = (await actionsOf(acme.id)).length
  expect((await patch(admin, { emailClaim: 'mail' })).json()).toMatchObject({ tested: false })
  expect((await actionsOf(acme.id)).slice(before)).toEqual(['sso.provider-changed'])
  expect((await patch(admin, { testedVersion: 99 })).json()).toEqual({ code: 'INVALID_REQUEST' })
  expect(await queuedTo('alert-sso-changed')).toEqual([admin.email, admin.email, admin.email])
})

test('a change that changes nothing, or that names what the provider does not have, does nothing', async () => {
  await markTested(provider.id)
  const before = await actionsOf(acme.id)
  const same = await send(admin, 'PATCH', `/${provider.id}`, { issuer: `${idp.issuer}/`, clientId: idp.clientId })
  expect(same.json()).toMatchObject({ tested: true, oidc: { issuer: idp.issuer } })
  for (const body of [{ ssoUrl: 'https://idp.acme.test' }, { name: 'https://acme.test' }]) {
    const answer = await send(admin, 'PATCH', `/${provider.id}`, body)
    expect([answer.statusCode, answer.json()]).toEqual([400, { code: 'INVALID_REQUEST' }])
  }
  expect(await actionsOf(acme.id)).toEqual(before)
})

test('a SAML provider is shown with what the identity provider asks for', async () => {
  const { id } = await register(admin, { ...samlProvider, emailAttribute: 'mail' })
  const certificate = new X509Certificate(certificates[0])
  const base = `https://reimbear.example/api/sso/${acme.id}/${id}/saml`
  const expected = {
    id,
    kind: 'saml',
    name: 'Acme SAML',
    enabled: true,
    autoProvision: true,
    tested: false,
    testedAt: null,
    onlyWayFor: 0,
    domains: [],
    saml: {
      idpEntityId: samlProvider.idpEntityId,
      ssoUrl: samlProvider.ssoUrl,
      certificates: [
        {
          id: certificate.fingerprint256.replaceAll(':', '').toLowerCase(),
          subject: 'CN=idp.test',
          expiresAt: certificate.validToDate.toISOString(),
        },
      ],
      requireSigned: 'assertion',
      emailAttribute: 'mail',
      nameAttribute: null,
      entityId: `${base}/metadata`,
      acsUrl: `${base}/acs`,
      metadataUrl: `${base}/metadata`,
    },
  }
  expect(await listed(admin, id)).toEqual(expected)
  const cleared = await send(admin, 'PATCH', `/${id}`, { emailAttribute: null, requireSigned: 'both' })
  expect(cleared.json().saml).toMatchObject({ emailAttribute: null, requireSigned: 'both' })
  expect((await listed(admin, provider.id)).oidc).toEqual({
    issuer: idp.issuer,
    clientId: idp.clientId,
    emailClaim: null,
    redirectUri: `https://reimbear.example/api/sso/${acme.id}/${provider.id}/oidc/callback`,
  })
})

const refusedProviders: [string, () => object | Promise<object>, string][] = [
  [
    'a certificate with a short key',
    async () => ({ ...samlProvider, certificates: [await certificateOf({ keySize: 1024 })] }),
    'CERTIFICATE_INVALID',
  ],
  [
    'a certificate whose key signs no response that we accept',
    async () => ({ ...samlProvider, certificates: [await certificateOf({ keyType: 'ec' })] }),
    'CERTIFICATE_INVALID',
  ],
  ['text that is not a certificate', () => ({ ...samlProvider, certificates: ['certificate'] }), 'CERTIFICATE_INVALID'],
  [
    'two certificates in one',
    () => ({ ...samlProvider, certificates: [`${certificates[0]}\n${certificates[1]}`] }),
    'CERTIFICATE_INVALID',
  ],
  [
    'a sign-in address without encryption',
    () => ({ ...samlProvider, ssoUrl: 'http://idp.acme.test/sso' }),
    'SSO_URL_INVALID',
  ],
  [
    'a sign-in address that runs a script',
    () => ({ ...samlProvider, ssoUrl: 'javascript:alert(1)' }),
    'SSO_URL_INVALID',
  ],
  ['a sign-in address that is not one', () => ({ ...samlProvider, ssoUrl: 'idp.acme.test' }), 'SSO_URL_INVALID'],
  [
    'a discovery document of another issuer',
    () => {
      idp.knobs.discoveryIssuer = 'https://evil.test'
      return oidcProvider()
    },
    'OIDC_DISCOVERY_FAILED',
  ],
  [
    'the address of the discovery document, whose issuer would not be compared',
    () => {
      idp.knobs.discoveryIssuer = 'https://evil.test'
      return oidcProvider({ issuer: `${idp.issuer}/.well-known/openid-configuration` })
    },
    'OIDC_DISCOVERY_FAILED',
  ],
  ...['?', '#', '/?'].map((end): [string, () => object, string] => [
    `an issuer that ends with ${end}`,
    () => oidcProvider({ issuer: `${idp.issuer}${end}` }),
    'OIDC_DISCOVERY_FAILED',
  ]),
  [
    'a discovery document whose issuer has several hundred kilobytes',
    () => {
      idp.knobs.discoveryIssuer = `https://login.microsoftonline.com/%${'25'.repeat(300_000)}`
      return oidcProvider()
    },
    'OIDC_DISCOVERY_FAILED',
  ],
  ['an issuer that is not an address', () => oidcProvider({ issuer: 'acme' }), 'OIDC_DISCOVERY_FAILED'],
  ['an issuer that has no address', () => oidcProvider({ issuer: 'https://gone.test' }), 'OIDC_DISCOVERY_FAILED'],
  ...['login.microsoftonline.com/common/v2.0', 'STS.windows.net//%2563onsumers', 'login.windows.net./{tenantid}'].map(
    (issuer): [string, () => object, string] => [
      `an issuer that serves every company: ${issuer}`,
      () => oidcProvider({ issuer: `https://${issuer}` }),
      'OIDC_MULTI_TENANT_ISSUER',
    ],
  ),
  ['a private address', () => oidcProvider({ issuer: 'https://10.0.0.1' }), 'SSO_PRIVATE_ADDRESS'],
  ['a private IPv6 address', () => oidcProvider({ issuer: 'https://[::1]' }), 'SSO_PRIVATE_ADDRESS'],
  [
    'a private address without encryption, on a port that is not listed',
    () => oidcProvider({ issuer: 'http://127.0.0.1:1' }),
    'SSO_PRIVATE_ADDRESS',
  ],
  [
    'a name with a private address',
    () => oidcProvider({ issuer: 'https://intranet.acme.test' }),
    'SSO_PRIVATE_ADDRESS',
  ],
]

async function certificateOf(options: { keySize?: number; keyType?: 'ec' }): Promise<string> {
  return (await generate([{ name: 'commonName', value: 'idp.test' }], { algorithm: 'sha256', ...options })).cert
}

test.each(refusedProviders)('a provider is refused with %s', async (_name, bodyOf, code) => {
  const answer = await send(admin, 'POST', '', await bodyOf())
  expect([answer.statusCode, answer.json()]).toEqual([422, { code }])
  expect(await superDb.$count(ssoProvider, eq(ssoProvider.companyId, acme.id))).toBe(1)
})

test('a changed address is checked like a new one', async () => {
  const { clientSecret } = idp
  const saml = await register(admin, samlProvider)
  const codeOf = async (id: string, body: object) => (await send(admin, 'PATCH', `/${id}`, body)).json().code
  expect(await codeOf(saml.id, { ssoUrl: 'http://idp.acme.test' })).toBe('SSO_URL_INVALID')
  expect(await codeOf(provider.id, { issuer: 'https://10.0.0.1', clientSecret })).toBe('SSO_PRIVATE_ADDRESS')
  expect(await codeOf(provider.id, { issuer: 'https://login.microsoftonline.com/common', clientSecret })).toBe(
    'OIDC_MULTI_TENANT_ISSUER',
  )
  idp.knobs.discoveryIssuer = 'https://evil.test'
  expect(await codeOf(provider.id, { clientSecret })).toBe('OIDC_DISCOVERY_FAILED')
  expect(await listed(admin, provider.id)).toMatchObject({ oidc: { issuer: idp.issuer } })
})

const EVERYONES = ['common', 'organizations', 'consumers', '9188040d-6c67-4c5b-b112-36a304b66dad', '{tenantid}']
const COMPANYS = ['72f988bf-86f1-41af-91ab-2d7cd011db47', 'acme.onmicrosoft.com', 'commons', '']

test.each(['login.microsoftonline.com', 'sts.windows.net', 'login.windows.net'])(
  'at %s, an issuer that belongs to everybody is known in every spelling',
  (host) => {
    for (const tenant of EVERYONES) {
      const escaped = `%${tenant.charCodeAt(1).toString(16)}`
      for (const issuer of [
        `https://${host}/${tenant}`,
        `https://${host}/${tenant}/`,
        `https://${host}/${tenant}/v2.0`,
        `https://${host}/${tenant.toUpperCase()}/v2.0`,
        `https://${host.toUpperCase()}/${tenant}`,
        `https://${host}./${tenant}`,
        `https://${host}:443/${tenant}`,
        `https://${host}:8443/${tenant}`,
        `https://someone@${host}/${tenant}`,
        `https://${host}//${tenant}`,
        `https://${host}/x/../${tenant}`,
        `https://${host}/%20${tenant}%20/v2.0`,
        `https://${host}/%2F${tenant}/v2.0`,
        `https://${host}/${tenant[0]}${escaped}${tenant.slice(2)}`,
        `https://${host}/${tenant[0]}${escaped.replaceAll('%', '%25')}${tenant.slice(2)}`,
        `https:\\\\${host}\\${tenant}`,
      ]) {
        expect(isMultiTenantIssuer(issuer), issuer).toBe(true)
      }
    }
    for (const tenant of COMPANYS) {
      expect(isMultiTenantIssuer(`https://${host}/${tenant}/v2.0`), tenant).toBe(false)
    }
    // What is still escaped cannot be read here, and the server could read one of the names in it.
    for (const path of ['%', '%zzcommon', '%EF%BD%83ommon', '%C2%A0common', 'ｃommon', '%25252563ommon']) {
      expect(isMultiTenantIssuer(`https://${host}/${path}/v2.0`), path).toBe(true)
    }
    expect(isMultiTenantIssuer(`https://${host}/%${'25'.repeat(300_000)}`)).toBe(true)
  },
)

test('an issuer of another host may use the same words', () => {
  for (const issuer of [
    'https://idp.acme.test/common',
    'https://login.microsoftonline.com.evil.test/common',
    'common',
  ]) {
    expect(isMultiTenantIssuer(issuer), issuer).toBe(false)
  }
})

test('a provider whose document names an issuer that belongs to everybody is refused', async () => {
  for (const tenant of EVERYONES) {
    idp.knobs.discoveryIssuer = `https://login.microsoftonline.com/${tenant}/v2.0`
    const answer = await send(admin, 'POST', '', oidcProvider({ name: 'Everybody' }))
    expect([answer.statusCode, answer.json()], tenant).toEqual([422, { code: 'OIDC_MULTI_TENANT_ISSUER' }])
  }
  const { clientSecret } = idp
  const changed = await send(admin, 'PATCH', `/${provider.id}`, { clientSecret })
  expect([changed.statusCode, changed.json()]).toEqual([422, { code: 'OIDC_MULTI_TENANT_ISSUER' }])
  // One that was registered before its document changed signs nobody in.
  const tried = await send(admin, 'POST', `/${provider.id}/test`)
  expect([tried.statusCode, tried.json()]).toEqual([422, { code: 'OIDC_DISCOVERY_FAILED' }])
  expect(await superDb.$count(ssoProvider, eq(ssoProvider.companyId, acme.id))).toBe(1)
})

test('a company has at most five providers', async () => {
  for (let count = 1; count < 5; count++) await register(admin, samlProvider)
  const sixth = await send(admin, 'POST', '', samlProvider)
  expect([sixth.statusCode, sixth.json()]).toEqual([409, { code: 'TOO_MANY_PROVIDERS' }])
  await register(adminOfBravo, samlProvider)
})

test('a company makes at most twenty attempts to reach a provider in ten minutes', async () => {
  // The provider of `beforeEach` was the first one.
  for (let count = 1; count < 20; count++) {
    expect((await send(admin, 'POST', '', oidcProvider({ issuer: 'https://gone.test' }))).statusCode).toBe(422)
  }
  const refused = await send(admin, 'POST', '', oidcProvider())
  expect([refused.statusCode, refused.json()]).toEqual([429, { code: 'RATE_LIMITED', retryAfter: expect.any(Number) }])
  expect((await send(admin, 'PATCH', `/${provider.id}`, { clientSecret: 'another' })).statusCode).toBe(429)
  expect((await send(admin, 'PATCH', `/${provider.id}`, { name: 'Renamed' })).statusCode).toBe(200)
  await register(adminOfBravo, oidcProvider())
})

test('a domain is verified by its DNS record', async () => {
  const added = (await send(admin, 'POST', `/${provider.id}/domains`, { domain: 'Acme-Two.test' })).json()
  expect(added).toEqual({
    id: expect.any(String),
    domain: 'acme-two.test',
    record: {
      name: '_reimbear-verify.acme-two.test',
      value: expect.stringMatching(/^reimbear-verify=[0-9a-f]{32}$/),
    },
  })
  const verify = () => send(admin, 'POST', `/${provider.id}/verify-domain`, { domain: 'acme-two.test' })
  expect((await verify()).json()).toEqual({ code: 'DOMAIN_RECORD_NOT_FOUND' })
  txtRecords.set(added.record.name, [['reimbear-verify=0'], ['v=spf1 -all']])
  expect((await verify()).json()).toEqual({ code: 'DOMAIN_RECORD_NOT_FOUND' })
  expect((await listed(admin, provider.id)).domains).toEqual([{ ...added, verified: false }])
  await superDb.execute('truncate auth.outbox')
  // The DNS cuts a long record into parts, and gives every record of the name.
  txtRecords.set(added.record.name, [['v=spf1 -all'], [added.record.value.slice(0, 9), added.record.value.slice(9)]])
  expect((await verify()).json()).toEqual({ verified: true })
  expect(await queuedTo('alert-sso-changed')).toEqual([admin.email])
  expect((await verify()).json()).toEqual({ verified: true })
  expect((await listed(admin, provider.id)).domains).toEqual([{ ...added, verified: true }])
  expect((await actionsOf(acme.id)).slice(-2)).toEqual(['sso.domain-added', 'sso.domain-verified'])
})

test('a domain is refused, kept once, and is that of one provider', async () => {
  const add = (domain: string) => send(admin, 'POST', `/${provider.id}/domains`, { domain })
  for (const domain of ['acme', 'acme.test.', 'https://acme.test', '127.0.0.1']) {
    const answer = await add(domain)
    expect([answer.statusCode, answer.json()], domain).toEqual([422, { code: 'DOMAIN_INVALID' }])
  }
  const added = await add('acme.test')
  expect((await add('ACME.test')).json()).toEqual(added.json())
  expect((await listed(admin, provider.id)).domains).toHaveLength(1)
  // A subdomain is another domain.
  txtRecords.set(added.json().record.name, [[added.json().record.value]])
  const verify = (domain: string) => send(admin, 'POST', `/${provider.id}/verify-domain`, { domain })
  expect((await verify('mail.acme.test')).statusCode).toBe(404)

  const other = await register(admin, samlProvider)
  for (const [actor, path] of [
    [adminOfBravo, `/${provider.id}/domains/${added.json().id}`],
    [admin, `/${other.id}/domains/${added.json().id}`],
  ] as const) {
    expect((await send(actor, 'DELETE', path)).statusCode).toBe(404)
  }
  expect((await send(admin, 'DELETE', `/${provider.id}/domains/${added.json().id}`)).statusCode).toBe(204)
  expect((await listed(admin, provider.id)).domains).toEqual([])
  expect((await actionsOf(acme.id)).at(-1)).toBe('sso.domain-removed')
})

test('a domain verified for a provider is verified at once for another one of the company only', async () => {
  await addVerifiedDomain(admin, provider.id, 'acme.test')
  const second = await register(admin, samlProvider)
  await superDb.execute('truncate auth.outbox')
  await addDomain(admin, second.id, 'acme.test')
  expect((await listed(admin, second.id)).domains).toMatchObject([{ domain: 'acme.test', verified: true }])
  expect(await queuedTo('alert-sso-changed')).toEqual([admin.email])
  expect((await actionsOf(acme.id)).slice(-2)).toEqual(['sso.domain-added', 'sso.domain-verified'])

  const ofBravo = await register(adminOfBravo, samlProvider)
  await addDomain(adminOfBravo, ofBravo.id, 'acme.test')
  expect((await listed(adminOfBravo, ofBravo.id)).domains).toMatchObject([{ domain: 'acme.test', verified: false }])
})

/** Makes a provider the only one that lets the people of Acme sign in, and makes them use it. */
async function requireSsoThrough(providerId: string): Promise<{ domainId: string }> {
  const { id } = await addVerifiedDomain(admin, providerId, 'acme.test')
  await markTested(providerId)
  await requireSso(superDb, acme.id)
  return { domainId: id }
}

test('what expires is renewed while single sign-on is required: the certificate', async () => {
  const { id } = await register(admin, samlProvider)
  await requireSsoThrough(id)
  const add = (certificate: string) => send(admin, 'POST', `/${id}/certificates`, { certificate })
  const remove = (certificateId: string) => send(admin, 'DELETE', `/${id}/certificates/${certificateId}`)
  const [first] = (await listed(admin, id)).saml.certificates

  const added = await add(certificates[1])
  expect(added.statusCode).toBe(201)
  expect((await listed(admin, id)).saml.certificates).toEqual([first, added.json()])
  expect((await remove(first.id)).statusCode).toBe(204)
  expect((await remove(first.id)).statusCode).toBe(404)
  expect(await listed(admin, id)).toMatchObject({ tested: true, saml: { certificates: [added.json()] } })
  const last = await remove(added.json().id)
  expect([last.statusCode, last.json()]).toEqual([409, { code: 'LAST_CERTIFICATE' }])
  expect((await actionsOf(acme.id)).slice(-2)).toEqual(['sso.certificate-added', 'sso.certificate-removed'])

  expect((await add(certificates[1])).json()).toEqual({ code: 'CERTIFICATE_EXISTS' })
  expect((await add('certificate')).json()).toEqual({ code: 'CERTIFICATE_INVALID' })
  expect([(await add(certificates[2])).statusCode, (await add(certificates[3])).statusCode]).toEqual([201, 201])
  const fourth = await add(certificates[0])
  expect([fourth.statusCode, fourth.json()]).toEqual([409, { code: 'TOO_MANY_CERTIFICATES' }])
  expect((await send(admin, 'POST', `/${provider.id}/certificates`, { certificate: certificates[0] })).statusCode).toBe(
    404,
  )
})

test('what expires is renewed while single sign-on is required: the client secret', async () => {
  await requireSsoThrough(provider.id)
  const renew = (clientSecret: string) => send(admin, 'PATCH', `/${provider.id}`, { clientSecret })
  const storedSecret = async () =>
    (await superDb.select().from(ssoProvider).where(eq(ssoProvider.id, provider.id)))[0]?.oidcClientSecretEncrypted
  const before = await storedSecret()
  const wrong = await renew('wrong-secret')
  expect([wrong.statusCode, wrong.json(), await storedSecret()]).toEqual([422, { code: 'OIDC_SECRET_REFUSED' }, before])
  expect((await renew(idp.clientSecret)).json()).toMatchObject({ tested: true })
  expect(await storedSecret()).not.toBe(before)
  expect((await actionsOf(acme.id)).at(-1)).toBe('sso.provider-changed')
})

test.each([
  [400, { error: 'invalid_client' }, {}, 'OIDC_SECRET_REFUSED'],
  [401, { error: 'invalid_client' }, { 'www-authenticate': 'Basic realm="idp"' }, 'OIDC_SECRET_REFUSED'],
  [401, { error: 'unauthorized_client' }, {}, 'OIDC_SECRET_REFUSED'],
  [400, { error: 'invalid_grant' }, {}, undefined],
  [500, { error: 'server_error' }, {}, 'OIDC_DISCOVERY_FAILED'],
])('a new client secret is judged by the answer of the provider: %i %o', async (status, body, headers, code) => {
  const { id } = await register(admin, oidcProvider({ issuer: tokenIssuer }))
  tokenAnswer = { status, body: JSON.stringify(body), headers }
  const answer = await send(admin, 'PATCH', `/${id}`, { clientSecret: 'a-new-secret' })
  expect([answer.statusCode, answer.json().code]).toEqual([code ? 422 : 200, code])
})

test('a change made while a client secret is tried is kept', async () => {
  const { id } = await register(admin, oidcProvider({ issuer: tokenIssuer }))
  let tries = 0
  meanwhile.token = async () => {
    tries += 1
    if (tries === 1) await send(admin, 'PATCH', `/${id}`, { emailClaim: 'mail' })
  }
  const answer = await send(admin, 'PATCH', `/${id}`, { clientSecret: 'a-new-secret' })
  expect([tries, answer.statusCode, answer.json().oidc.emailClaim]).toEqual([2, 200, 'mail'])
})

test('a new issuer needs a new client secret, and never gets the one that is stored', async () => {
  const before = await rawRows(superDb, 'auth.sso_provider')
  const change = (body: object) => send(admin, 'PATCH', `/${provider.id}`, body)
  for (const body of [{ issuer: tokenIssuer }, { issuer: tokenIssuer, clientId: 'another', name: 'Renamed' }]) {
    const refused = await change(body)
    expect([refused.statusCode, refused.json()]).toEqual([422, { code: 'CLIENT_SECRET_REQUIRED' }])
  }
  expect([asked, await rawRows(superDb, 'auth.sso_provider')]).toEqual([[], before])

  const changed = await change({ issuer: tokenIssuer, clientSecret: 'a-new-secret' })
  expect([changed.statusCode, changed.json().oidc.issuer]).toEqual([200, tokenIssuer])
  expect(asked.at(-1)).toEqual({ path: '/token', secret: 'a-new-secret' })
})

test('a client secret is not sent to an issuer that another administrator chose while it was tried', async () => {
  const { id } = await register(admin, oidcProvider({ issuer: `${tokenIssuer}/first` }))
  const second = { issuer: `${tokenIssuer}/second`, clientSecret: 'secret-of-second' }
  /** Makes a change, and the change to the second issuer while the first one is asked about it. */
  const changeDuring = async (body: object) => {
    asked = []
    meanwhile.token = async () => {
      meanwhile = {}
      expect((await send(admin, 'PATCH', `/${id}`, second)).statusCode).toBe(200)
    }
    return send(admin, 'PATCH', `/${id}`, body)
  }
  const secretsSent = () => asked.filter(({ secret }) => secret !== null)

  const refused = await changeDuring({ clientSecret: 'secret-of-first' })
  expect([refused.statusCode, refused.json()]).toEqual([422, { code: 'CLIENT_SECRET_REQUIRED' }])
  expect(secretsSent()).toEqual([
    { path: '/first/token', secret: 'secret-of-first' },
    { path: '/second/token', secret: 'secret-of-second' },
  ])
  expect((await listed(admin, id)).oidc.issuer).toBe(second.issuer)

  // A request that names the issuer of its secret is made again with that issuer.
  const third = { issuer: `${tokenIssuer}/third`, clientSecret: 'secret-of-third' }
  expect((await send(admin, 'PATCH', `/${id}`, { ...third, issuer: `${tokenIssuer}/first` })).statusCode).toBe(200)
  const changed = await changeDuring(third)
  expect([changed.statusCode, changed.json().oidc.issuer]).toEqual([200, third.issuer])
  expect(secretsSent()).toEqual([
    { path: '/third/token', secret: 'secret-of-third' },
    { path: '/second/token', secret: 'secret-of-second' },
    { path: '/third/token', secret: 'secret-of-third' },
  ])
})

/** Everything that a change of single sign-on writes. */
const written = async () => [
  await rawRows(superDb, 'auth.sso_provider'),
  await rawRows(superDb, 'auth.sso_domain'),
  await rawRows(superDb, 'auth.outbox'),
  await actionsOf(acme.id),
]

const ofAdmin = () => and(eq(membership.companyId, acme.id), eq(membership.userId, admin.id))
const demoted = { roles: ['employee' as const], emergencyAccess: false }

test.each([
  ['discovery', 'POST', '', () => oidcProvider({ issuer: tokenIssuer })],
  ['discovery', 'PATCH', '/:id', () => ({ issuer: `${tokenIssuer}/new`, clientSecret: 'a-new-secret' })],
  ['token', 'PATCH', '/:id', () => ({ clientSecret: 'a-new-secret' })],
  ['dns', 'POST', '/:id/verify-domain', () => ({ domain: 'acme.test' })],
] as const)('an administrator demoted while the server waits (%s) changes nothing: %s %s', async (...of) => {
  const [place, method, path, bodyOf] = of
  await seedActor(acme.id, 'ann@acme.test', 'admin')
  const { id } = await register(admin, oidcProvider({ issuer: tokenIssuer }))
  await addDomain(admin, id, 'acme.test')
  const before = await written()
  let demotions = 0
  meanwhile[place] = async () => {
    demotions += 1
    await superDb.update(membership).set(demoted).where(ofAdmin())
  }
  const answer = await send(admin, method, path.replace(':id', id), bodyOf())
  expect([demotions, answer.statusCode, answer.json()]).toEqual([1, 403, { code: 'FORBIDDEN' }])
  expect(await written()).toEqual(before)
})

test('every change is refused to an administrator who is demoted or removed while it waits for the company', async () => {
  await seedActor(acme.id, 'ann@acme.test', 'admin')
  const { id } = await register(admin, { ...samlProvider, certificates: certificates.slice(0, 2) })
  const [certificate] = (await listed(admin, id)).saml.certificates
  const domain = await addDomain(admin, id, 'acme.test')
  const before = await written()
  const changes: [string, string, object?][] = [
    ['POST', '', samlProvider],
    ['PATCH', `/${id}`, { name: 'Renamed' }],
    ['DELETE', `/${id}`],
    ['POST', `/${id}/certificates`, { certificate: certificates[2] }],
    ['DELETE', `/${id}/certificates/${certificate.id}`],
    ['POST', `/${id}/domains`, { domain: 'other.test' }],
    ['DELETE', `/${id}/domains/${domain.id}`],
    ['POST', `/${id}/verify-domain`, { domain: 'acme.test' }],
  ]
  const losses = [
    [demoted, 403, 'FORBIDDEN'],
    [{ removedAt: new Date(), emergencyAccess: false }, 404, 'NOT_FOUND'],
  ] as const
  for (const [method, path, body] of changes) {
    for (const [loss, status, code] of losses) {
      const { waiting } = await superDb.transaction(async (tx) => {
        await lockCompany(tx, acme.id)
        await tx.update(membership).set(loss).where(ofAdmin())
        const waiting = send(admin, method, path, body)
        await untilWaiting(superDb, 1)
        return { waiting }
      })
      const answer = await waiting
      expect([answer.statusCode, answer.json()], `${method} ${path}`).toEqual([status, { code }])
      const restored = { roles: ['admin' as const], emergencyAccess: true, removedAt: null }
      await superDb.update(membership).set(restored).where(ofAdmin())
    }
  }
  expect(await written()).toEqual(before)
})

test('while single sign-on is required, the last provider that works stays as it is', async () => {
  const { domainId } = await requireSsoThrough(provider.id)
  const session = await signInThrough(provider.id)
  const before = await listed(admin, provider.id)
  for (const [method, path, body] of [
    ['PATCH', '', { enabled: false }],
    ['PATCH', '', { emailClaim: 'mail' }],
    ['DELETE', '', undefined],
    ['DELETE', `/domains/${domainId}`, undefined],
  ] as const) {
    const answer = await send(admin, method, `/${provider.id}${path}`, body)
    expect([answer.statusCode, answer.json()]).toEqual([409, { code: 'SSO_IS_REQUIRED' }])
  }
  expect([await listed(admin, provider.id), await session.isOpen(), await openFlows()]).toEqual([before, true, 1])

  // The way out: a second provider that works.
  const second = await register(admin, samlProvider)
  await addDomain(admin, second.id, 'acme.test')
  await markTested(second.id)
  expect((await send(admin, 'DELETE', `/${provider.id}`)).statusCode).toBe(204)
  expect((await actionsOf(acme.id)).at(-1)).toBe('sso.provider-deleted')
})

test('a provider that knows people keeps its name at the identity provider', async () => {
  const saml = await register(admin, samlProvider)
  for (const { id } of [provider, saml]) {
    await superDb.insert(ssoIdentity).values({ providerId: id, subject: 'known', userId: employee.id })
  }
  for (const [id, body] of [
    [provider.id, { issuer: tokenIssuer, clientSecret: 'a-new-secret' }],
    [saml.id, { idpEntityId: 'https://other.acme.test' }],
  ] as const) {
    const answer = await send(admin, 'PATCH', `/${id}`, body)
    expect([answer.statusCode, answer.json()]).toEqual([409, { code: 'PROVIDER_HAS_IDENTITIES' }])
  }
  const same = await send(admin, 'PATCH', `/${saml.id}`, { idpEntityId: samlProvider.idpEntityId, name: 'Renamed' })
  expect(same.statusCode).toBe(200)
})

test('what a provider opened ends when it is disabled, deleted, or loses a verified domain', async () => {
  const [verified, pending] = [
    await addVerifiedDomain(admin, provider.id, 'acme.test'),
    await addDomain(admin, provider.id, 'pending.test'),
  ]
  const stops: [string, string, object?][] = [
    ['DELETE', `/${provider.id}/domains/${verified.id}`],
    ['PATCH', `/${provider.id}`, { enabled: false }],
    ['DELETE', `/${provider.id}`],
  ]
  const other = await register(admin, samlProvider)
  const elsewhere = await signInThrough(other.id)
  for (const [method, path, body] of stops) {
    const session = await signInThrough(provider.id)
    if (path.endsWith(verified.id)) {
      await send(admin, 'DELETE', `/${provider.id}/domains/${pending.id}`)
      await send(admin, 'PATCH', `/${provider.id}`, { name: 'Renamed' })
    }
    expect([await session.isOpen(), await openFlows()]).toEqual([true, 2])
    expect((await send(admin, method, path, body)).statusCode).toBeLessThan(300)
    expect([await session.isOpen(), await openFlows()], `${method} ${path}`).toEqual([false, 1])
  }
  expect(await elsewhere.isOpen()).toBe(true)
})

test('a sign-in that is finishing while the provider is disabled leaves no session', async () => {
  const { sessions, authDb } = server.deps
  const { promise: mayFinish, resolve: finish } = Promise.withResolvers<void>()
  const { promise: isHeld, resolve: held } = Promise.withResolvers<void>()
  const signIn = withCompany(authDb, acme.id, async (tx) => {
    await tx.select().from(ssoProvider).where(eq(ssoProvider.id, provider.id)).for('share')
    held()
    await mayFinish
    const sso = { providerId: provider.id, companyId: acme.id }
    return sessions.create(tx, { userId: employee.id, method: 'oidc', sso })
  })
  await isHeld
  const disabling = send(admin, 'PATCH', `/${provider.id}`, { enabled: false })
  await untilWaiting(superDb, 1)
  finish()
  const { token } = await signIn
  expect((await disabling).statusCode).toBe(200)
  expect(await sessions.find(token)).toBeNull()
})

test('a provider and a role change at the same moment without blocking each other', async () => {
  const { id } = await register(admin, samlProvider)
  const { audit, authDb } = server.deps
  const ofEmployee = and(eq(membership.companyId, acme.id), eq(membership.userId, employee.id))
  for (let round = 1; round <= 40; round++) {
    const roleChange = withCompany(authDb, acme.id, async (tx) => {
      await lockCompany(tx, acme.id)
      await tx
        .update(membership)
        .set({ roles: round % 2 ? ['admin'] : ['employee'] })
        .where(ofEmployee)
      await audit.recordEvent(tx, { companyId: acme.id, actorId: admin.id, action: 'member.roles-changed' })
    })
    const [renamed] = await Promise.all([send(admin, 'PATCH', `/${id}`, { name: `Round ${round}` }), roleChange])
    expect(renamed.statusCode).toBe(200)
  }
})

test('events name what changed by id only', async () => {
  const { id: domainId } = await addVerifiedDomain(admin, provider.id, 'acme.test')
  const events = await superDb.execute<{ action: string; actor_id: string; target_id: string; data: object }>(
    sql`select action, actor_id, target_id, data from app.audit_event where company_id = ${acme.id} order by seq`,
  )
  const by = { actor_id: admin.id, target_id: provider.id }
  expect(events.rows).toEqual([
    { action: 'sso.provider-created', ...by, data: {} },
    { action: 'sso.domain-added', ...by, data: { domainId } },
    { action: 'sso.domain-verified', ...by, data: { domainId } },
  ])
})

test('what does not exist is not found', async () => {
  const unknown = randomUUID()
  for (const [method, path, body] of [
    ['PATCH', `/${unknown}`, { name: 'Renamed' }],
    ['DELETE', `/${unknown}`, undefined],
    ['POST', `/${unknown}/certificates`, { certificate: certificates[0] }],
    ['DELETE', `/${unknown}/certificates/${'0'.repeat(64)}`, undefined],
    ['POST', `/${unknown}/domains`, { domain: 'acme.test' }],
    ['DELETE', `/${provider.id}/domains/${unknown}`, undefined],
    ['POST', `/${unknown}/verify-domain`, { domain: 'acme.test' }],
  ] as const) {
    const answer = await send(admin, method, path, body)
    expect([answer.statusCode, answer.json()], `${method} ${path}`).toEqual([404, { code: 'NOT_FOUND' }])
  }
  expect(await superDb.$count(ssoDomain)).toBe(0)
})
