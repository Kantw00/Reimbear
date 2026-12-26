import { isIP } from 'node:net'
import * as client from 'openid-client'
import type { Deps } from '../../deps.ts'
import type { FlowRow } from './flows.ts'
import type { SsoAssertion } from './linking.ts'
import { createGuardedFetch, isPublicAddress } from './net-guard.ts'
import { type ProviderRow, providerUrls } from './providers.ts'

/** A provider whose address is not public, and that the operator of the server did not list. */
class PrivateAddress extends Error {
  override readonly name = 'PrivateAddress'
}

/** A provider whose document names an issuer that belongs to everybody. */
class MultiTenantIssuer extends Error {
  override readonly name = 'MultiTenantIssuer'
}

/** How many causes of an error are followed, so that a cause that leads back to its error cannot loop. */
const MAX_CAUSES = 5

/** Tells whether a request failed because the provider has an address that is not public. */
export function isPrivateAddressError(error: unknown): boolean {
  let current = error
  for (let causes = 0; causes <= MAX_CAUSES && current instanceof Error; causes++) {
    if (current instanceof PrivateAddress) return true
    current = current.cause
  }
  return false
}

/** Tells whether a provider was refused because its document names an issuer that belongs to everybody. */
export const isMultiTenantIssuerError = (error: unknown) => error instanceof MultiTenantIssuer

/**
 * Reads the configuration that a provider publishes, for a client that proves itself with a secret. Every later request
 * of the configuration goes through the same guarded `fetch`. Never call it inside a scope: it waits for the provider.
 */
export async function discoverOidc(
  deps: Deps,
  input: { companyId: string; issuer: string; clientId: string; clientSecret: string },
): Promise<client.Configuration> {
  const { companyId, clientId, clientSecret } = input
  const issuer = issuerUrl(input.issuer)
  const isPrivate = deps.config.ssoPrivateOrigins.includes(issuer.origin)
  const host = issuer.hostname.replace(/^\[(.*)\]$/, '$1')
  // Said here for an address that is written in the issuer, and by `guardedFetch` for a name.
  if (!isPrivate && isIP(host) !== 0 && !isPublicAddress(host)) throw new PrivateAddress()

  const execute = [client.enableNonRepudiationChecks]
  if (isPrivate && issuer.protocol === 'http:') execute.push(client.allowInsecureRequests)
  try {
    const config = await client.discovery(issuer, clientId, clientSecret, client.ClientSecretPost(clientSecret), {
      execute,
      [client.customFetch]: guardedFetch(deps, companyId) as client.CustomFetch,
    })
    checkNamedIssuer(config.serverMetadata().issuer)
    return config
  } catch (error) {
    // The library refuses a document that names another issuer, and gives the document as the cause. The administrator
    // is still told when that issuer belongs to everybody.
    const { cause } = error as { cause?: { body?: { issuer?: unknown } | null } | null }
    checkNamedIssuer(cause?.body?.issuer)
    throw error
  }
}

/** The longest issuer that is read, in characters. An administrator types one, and a document can hold any text. */
const MAX_ISSUER_LENGTH = 2_048

/**
 * Reads an issuer that was typed. The library compares it with the one of the document, except for the address of a
 * document. A `?` or a `#` is refused as text: with nothing after it, the parsed address does not show it.
 */
function issuerUrl(issuer: string): URL {
  if (issuer.length > MAX_ISSUER_LENGTH || /[?#]/.test(issuer)) throw new Error('The issuer is not one')
  const url = new URL(issuer)
  if (url.href.includes('/.well-known/')) throw new Error('The issuer is not one')
  return url
}

/**
 * Refuses the issuer that a discovery document names when it belongs to everybody. At Microsoft, the document can name
 * another issuer than the one that was asked for, and the library accepts it: it puts the tenant of each person in
 * place of `{tenantid}`.
 */
function checkNamedIssuer(issuer: unknown): void {
  if (typeof issuer !== 'string') return
  if (issuer.length > MAX_ISSUER_LENGTH) throw new Error('The issuer of the document is too long')
  if (isMultiTenantIssuer(issuer)) throw new MultiTenantIssuer()
}

function guardedFetch(deps: Deps, companyId: string): typeof fetch {
  return createGuardedFetch({
    companyId,
    privateOrigins: deps.config.ssoPrivateOrigins,
    lookup: async (hostname, signal) => {
      const addresses = await deps.lookup(hostname, signal)
      if (!addresses.every(({ address }) => isPublicAddress(address))) throw new PrivateAddress()
      return addresses
    },
  })
}

/** Where Microsoft signs people in, under its present name and its older ones. */
const MICROSOFT_HOSTS = new Set(['login.microsoftonline.com', 'sts.windows.net', 'login.windows.net'])

/** The tenants of everybody: three names, and the id of the one that holds all personal accounts. */
const MULTI_TENANT = new Set(['common', 'organizations', 'consumers', '9188040d-6c67-4c5b-b112-36a304b66dad'])

/**
 * Tells whether an issuer signs in the people of every company and not those of one. Its owner is Microsoft, so anyone
 * with an account of any company would pass for a person of this one.
 */
export function isMultiTenantIssuer(issuer: string): boolean {
  const url = URL.parse(issuer)
  // A name can end with a dot.
  if (!url || !MICROSOFT_HOSTS.has(url.hostname.replace(/\.$/, ''))) return false
  const path = unescaped(url.pathname)
  // Nothing in the issuer of a company needs an escape, and what cannot be read here could be one of the names below.
  if (path.includes('%')) return true
  const [tenant = ''] = path
    .split(/[/\\]/)
    .map((segment) => segment.trim().toLowerCase())
    .filter((segment) => segment !== '')
  // In a document, `{tenantid}` stands for the tenant of whoever signs in.
  return MULTI_TENANT.has(tenant) || /^\{.*\}$/.test(tenant)
}

/** How often escapes are undone. An issuer that was escaped more often than this has no good reason for it. */
const UNESCAPE_PASSES = 3

/** An escaped character is still that character for the server that reads the path, also when it was escaped twice. */
function unescaped(path: string): string {
  let read = path
  for (let pass = 0; pass < UNESCAPE_PASSES; pass++) {
    read = read.replace(/%([0-7][0-9a-f])/gi, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16)))
  }
  return read
}

/**
 * Asks the provider whether it knows the client secret of a configuration, by exchanging a code that does not exist: a
 * provider that accepts the secret refuses the code. Throws if the provider gives neither answer.
 */
export async function isSecretAccepted(config: client.Configuration, redirectUri: string): Promise<boolean> {
  try {
    await client.genericGrantRequest(config, 'authorization_code', {
      code: client.randomState(),
      redirect_uri: redirectUri,
      code_verifier: client.randomPKCECodeVerifier(),
    })
    return true
  } catch (error) {
    // The status 401 is reserved for a client that is not recognised, and some providers send it with another code.
    if (error instanceof client.WWWAuthenticateChallengeError && error.status === 401) return false
    if (!(error instanceof client.ResponseBodyError)) throw error
    return error.status !== 401 && error.error !== 'invalid_client'
  }
}

async function configurationOf(
  deps: Deps,
  { provider, clientSecret }: { provider: ProviderRow; clientSecret: string },
): Promise<client.Configuration> {
  const { companyId, oidcIssuer: issuer, oidcClientId: clientId } = provider
  if (issuer === null || clientId === null) throw new Error('The provider does not use OpenID Connect')
  return discoverOidc(deps, { companyId, issuer, clientId, clientSecret })
}

/**
 * Makes the address at which a person signs in at a provider, and the three secrets that tie the answer to this start.
 * Never call it inside a scope: it waits for the provider.
 */
export async function startOidc(
  deps: Deps,
  input: { provider: ProviderRow; clientSecret: string },
): Promise<{ url: string; state: string; nonce: string; pkceVerifier: string }> {
  const config = await configurationOf(deps, input)
  const [state, nonce, pkceVerifier] = [client.randomState(), client.randomNonce(), client.randomPKCECodeVerifier()]
  const url = client.buildAuthorizationUrl(config, {
    redirect_uri: providerUrls(deps, input.provider).redirectUri,
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: await client.calculatePKCECodeChallenge(pkceVerifier),
    code_challenge_method: 'S256',
  })
  return { url: url.href, state, nonce, pkceVerifier }
}

/**
 * Exchanges the code that the browser brought back, in the query `search` of the callback, for what the provider says
 * of the person. The library checks the answer and the signature of the ID token, and throws for whatever is wrong with
 * them. The tokens of the provider are not kept. Never call it inside a scope: it waits for the provider.
 */
export async function finishOidc(
  deps: Deps,
  input: { provider: ProviderRow; clientSecret: string; flow: FlowRow; search: string },
): Promise<SsoAssertion> {
  const { provider, flow, search } = input
  const { nonce, pkceVerifier } = flow
  // Without them, the library would not check that the answer has none.
  if (nonce === null || pkceVerifier === null) throw new Error('The flow does not use OpenID Connect')
  const config = await configurationOf(deps, input)
  // The address that the provider knows, whatever the name by which the server was reached.
  const currentUrl = new URL(providerUrls(deps, provider).redirectUri)
  currentUrl.search = search
  const tokens = await client.authorizationCodeGrant(config, currentUrl, {
    pkceCodeVerifier: pkceVerifier,
    expectedState: currentUrl.searchParams.get('state') ?? '',
    expectedNonce: nonce,
    idTokenExpected: true,
  })
  const claims = tokens.claims()
  if (!claims) throw new Error('The provider gave no ID token')

  const emailClaim = provider.oidcEmailClaim ?? 'email'
  const isAddressMissing = (claims[emailClaim] ?? null) === null
  const source = isAddressMissing ? await client.fetchUserInfo(config, tokens.access_token, claims.sub) : claims
  // The ID token can deny an address that only the user-info endpoint gives: one denial is enough.
  const verified: unknown[] = [claims.email_verified, source.email_verified]
  return {
    subject: claims.sub,
    email: source[emailClaim],
    emailVerified: verified.find((value) => value === false || value === 'false') ?? source.email_verified,
    name: typeof claims.name === 'string' ? claims.name : null,
  }
}
