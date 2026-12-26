import type { Role } from '@reimbear/core'
import { and, eq } from 'drizzle-orm'
import { flowCookieName } from '../../src/auth/cookies.ts'
import { authUser, membership } from '../../src/db/auth-schema.ts'
import { createDb } from '../../src/db/client.ts'
import { valid } from '../valid-env.ts'
import { address, seedCompany, seedMember, seedPerson, seedSession } from './identity.ts'
import { type Keycloak, registerSamlClient, samlSettingsOf, signInAtKeycloak } from './keycloak.ts'
import { createTestDatabase } from './postgres.ts'
import { type Call, startTestServer } from './server.ts'

const FLOW_COOKIE = flowCookieName(new URL(valid.PUBLIC_URL))

/**
 * Signs a person of Keycloak in to a new company, whose administrator has just set Keycloak up through the API. Returns
 * how the server answered the browser that came back, and what the person then is in the company: `roles` is empty for
 * someone who did not get in.
 */
export async function signInThroughKeycloak(
  keycloak: Keycloak,
  kind: 'oidc' | 'saml',
  email: string,
): Promise<{ statusCode: number; roles: Role[]; verified: boolean }> {
  const { domain, normalized } = address(email)
  const txtRecords = new Map<string, string[][]>()
  // What was started is stopped in the opposite order, also when a step fails.
  await using cleanup = new AsyncDisposableStack()
  const database = cleanup.adopt(await createTestDatabase(), (created) => created.drop())
  const superDb = cleanup.adopt(createDb(database.superuserUrl), (db) => db.$client.end())
  const server = cleanup.adopt(
    await startTestServer(database, {
      env: { SSO_PRIVATE_ORIGINS: keycloak.origin },
      build: { resolveTxt: async (name) => txtRecords.get(name) ?? [] },
    }),
    (started) => started.stop(),
  )

  const { id: company } = await seedCompany(superDb)
  const admin = await seedPerson(superDb, { email: `admin@${domain}`, secondFactor: true })
  await seedMember(superDb, company, admin.id, ['admin'])
  const { cookie } = await seedSession(superDb, admin.id, 'password+totp')

  /** Sends a request that must succeed, and reads the answer. */
  const post = async (path: string, body: object, options: { cookie?: string; company?: string } = {}) => {
    const answer = await server.call('POST', `/api/sso${path}`, { body, ...options })
    if (answer.statusCode >= 300) throw new Error(`POST ${path} answered ${answer.statusCode}: ${answer.body}`)
    return answer
  }
  const manage = async (path: string, body: object) =>
    (await post(`/providers${path}`, body, { cookie, company })).json()

  const provider = await manage('', { kind, name: 'Keycloak', ...(await settingsOf(keycloak, kind)) })
  if (kind === 'saml') await registerSamlClient(keycloak, provider.saml)
  const { record } = await manage(`/${provider.id}/domains`, { domain })
  txtRecords.set(record.name, [[record.value]])
  await manage(`/${provider.id}/verify-domain`, { domain })

  const started = await post(`/${company}/${provider.id}/start`, {})
  const flowCookie = started.cookies.find(({ name }) => name === FLOW_COOKIE)?.value
  const returned = await signInAtKeycloak(started.json().url, { email, password: keycloak.user.password })
  const { statusCode } = await server.call(...comeBack(keycloak, returned, `${FLOW_COOKIE}=${flowCookie}`))

  const [member] = await superDb
    .select({ roles: membership.roles, verifiedAt: authUser.emailVerifiedAt })
    .from(membership)
    .innerJoin(authUser, eq(authUser.id, membership.userId))
    .where(and(eq(membership.companyId, company), eq(authUser.emailNormalized, normalized)))
  return { statusCode, roles: member?.roles ?? [], verified: (member?.verifiedAt ?? null) !== null }
}

/** What an administrator copies from Keycloak, as the API takes it. */
async function settingsOf(keycloak: Keycloak, kind: 'oidc' | 'saml'): Promise<object> {
  if (kind === 'oidc') {
    const { issuer, clientId, clientSecret } = keycloak
    return { issuer, clientId, clientSecret }
  }
  const { entityId, ssoUrl, certificate } = await samlSettingsOf(keycloak)
  return { idpEntityId: entityId, ssoUrl, certificates: [certificate] }
}

/** The request with which a browser comes back: a page load for a redirect, and a post for the form of SAML. */
function comeBack(
  { origin }: Keycloak,
  returned: Awaited<ReturnType<typeof signInAtKeycloak>>,
  cookie: string,
): Parameters<Call> {
  if (returned.kind === 'redirect') {
    const { pathname, search } = new URL(returned.location)
    return ['GET', pathname + search, { origin: null, cookie }]
  }
  const headers = { 'content-type': 'application/x-www-form-urlencoded' }
  const body = new URLSearchParams(returned.fields).toString()
  return ['POST', new URL(returned.action).pathname, { origin, cookie, headers, body }]
}
