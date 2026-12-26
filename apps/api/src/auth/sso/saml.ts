import { type Profile, SAML, type SamlConfig, ValidateInResponseTo } from '@node-saml/node-saml'
import { DrizzleQueryError } from 'drizzle-orm'
import type { Deps } from '../../deps.ts'
import type { SsoAssertion } from './linking.ts'
import { type ProviderRow, providerUrls } from './providers.ts'
import { assertSignatureAlgorithms, SamlRefused } from './saml-algorithms.ts'
import { postgresSamlStore } from './saml-store.ts'

export { SamlRefused }

const MAX_RESPONSE_LENGTH = 350_000

const BEARER = 'urn:oasis:names:tc:SAML:2.0:cm:bearer'

/**
 * The options of the library for one provider. `requestId` is the id that it gives to what it makes: the request of a
 * sign-in, or the metadata.
 */
export function samlConfig(deps: Deps, provider: ProviderRow, requestId: string): SamlConfig {
  const { samlIdpEntityId, samlSsoUrl, samlCertificates, samlRequireSigned } = provider
  if (samlIdpEntityId === null || samlSsoUrl === null || samlCertificates === null) {
    throw new Error('The provider does not use SAML')
  }
  const { acsUrl, entityId } = providerUrls(deps, provider)
  return {
    callbackUrl: acsUrl,
    issuer: entityId,
    audience: entityId,
    idpCert: samlCertificates,
    idpIssuer: samlIdpEntityId,
    entryPoint: samlSsoUrl,
    wantAssertionsSigned: samlRequireSigned !== 'response',
    wantAuthnResponseSigned: samlRequireSigned !== 'assertion',
    // By default the library would accept a response that nobody asked for, and the same assertion more than once.
    validateInResponseTo: ValidateInResponseTo.always,
    rejectReplayedAssertions: true,
    requestIdExpirationPeriodMs: 600_000,
    acceptedClockSkewMs: 120_000,
    maxAssertionAgeMs: 600_000,
    signatureAlgorithm: 'sha256',
    digestAlgorithm: 'sha256',
    disableRequestedAuthnContext: true,
    identifierFormat: null,
    generateUniqueId: () => requestId,
    cacheProvider: postgresSamlStore(deps.authDb, provider.id),
  }
}

/** The address at which a person signs in at a provider. `startFlow` stores the request id. */
export async function samlStartUrl(deps: Deps, provider: ProviderRow, requestId: string): Promise<string> {
  return new SAML(samlConfig(deps, provider, requestId)).getAuthorizeUrlAsync('', undefined, {})
}

/** What an administrator can give to the identity provider instead of our addresses. */
export function samlMetadata(deps: Deps, provider: ProviderRow): string {
  return new SAML(samlConfig(deps, provider, `_${provider.id}`)).generateServiceProviderMetadata(null, null)
}

/**
 * Checks a response, as the form of the browser holds it, and returns what the provider says of the person and the id of
 * the request that it answers, which is used up. Throws `SamlRefused` for whatever is wrong with the response.
 *
 * The caller still checks that this browser made the request. Never call it inside a scope: it uses the pool.
 */
export async function validateSamlResponse(
  deps: Deps,
  provider: ProviderRow,
  samlResponse: string,
): Promise<{ assertion: SsoAssertion; inResponseTo: string }> {
  if (samlResponse.length > MAX_RESPONSE_LENGTH) throw new SamlRefused('too_large')
  // Decoded as the library decodes it.
  assertSignatureAlgorithms(Buffer.from(samlResponse, 'base64').toString('utf8'))
  const profile = await verifiedProfile(new SAML(samlConfig(deps, provider, '')), samlResponse)
  assertDeliveredHere(profile, providerUrls(deps, provider).acsUrl)
  const { inResponseTo } = profile
  if (typeof inResponseTo !== 'string') throw new SamlRefused('unsolicited')
  return { assertion: assertionOf(provider, profile), inResponseTo }
}

async function verifiedProfile(saml: SAML, samlResponse: string): Promise<Profile> {
  const { profile } = await saml.validatePostResponseAsync({ SAMLResponse: samlResponse }).catch((error: unknown) => {
    // The store failed, which says nothing about the response.
    if (error instanceof DrizzleQueryError) throw error
    throw new SamlRefused('signature')
  })
  if (!profile) throw new SamlRefused('no_assertion')
  return profile
}

/** The parts that we read of the assertion that the library verified, as it parsed them. */
type XmlElement = { $?: Record<string, string> }
type VerifiedAssertion = {
  Conditions?: XmlElement[]
  Subject?: { SubjectConfirmation?: (XmlElement & { SubjectConfirmationData?: XmlElement[] })[] }[]
}

/**
 * Makes two checks that the library leaves out: the assertion says from when and until when it holds, and it was made to
 * be delivered at `acsUrl`. A second confirmation is refused, because the library may have checked the times of that one.
 */
function assertDeliveredHere(profile: Profile, acsUrl: string): void {
  const { Conditions, Subject } = (profile.getAssertion?.().Assertion ?? {}) as VerifiedAssertion
  const validity = Conditions?.[0]?.$
  if (!validity?.NotBefore || !validity.NotOnOrAfter) throw new SamlRefused('validity_missing')

  const [confirmation, ...others] = Subject?.[0]?.SubjectConfirmation ?? []
  const recipient = confirmation?.SubjectConfirmationData?.[0]?.$?.Recipient
  if (others.length > 0 || confirmation?.$?.Method !== BEARER || recipient !== acsUrl) {
    throw new SamlRefused('recipient_mismatch')
  }
}

function assertionOf(provider: ProviderRow, profile: Profile): SsoAssertion {
  // Not from the profile itself, where the library puts values of its own under some names.
  const attributes = (profile.attributes ?? {}) as Record<string, unknown>
  const read = (name: string) => (Object.hasOwn(attributes, name) ? attributes[name] : undefined)
  const readText = (name: string) => {
    const value = read(name)
    return typeof value === 'string' && value.trim() !== '' ? value : null
  }

  // The library leaves it out when the assertion has none, and `SUBJECT_INVALID` says so.
  const subject = profile.nameID ?? ''
  const fullName = [readText('givenName'), readText('surname')].filter((part) => part !== null).join(' ')
  return {
    subject,
    email: read(provider.samlEmailAttribute ?? 'email') ?? (subject.includes('@') ? subject : null),
    emailVerified: null,
    name: readText(provider.samlNameAttribute ?? 'name') ?? (fullName || null),
  }
}
