import { X509Certificate } from 'node:crypto'
import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import { companyKey, decryptSecret, encryptSecret } from '../../crypto/secrets.ts'
import { session, ssoDomain, ssoFlow, ssoProvider } from '../../db/auth-schema.ts'
import type { Tx } from '../../db/client.ts'
import type { Deps } from '../../deps.ts'

export type ProviderRow = typeof ssoProvider.$inferSelect

/** A provider of the company of `tx`, enabled or not, or null. The database hides those of other companies. */
export async function loadProvider(tx: Tx, providerId: string): Promise<ProviderRow | null> {
  const [provider] = await tx.select().from(ssoProvider).where(eq(ssoProvider.id, providerId))
  return provider ?? null
}

/** The domains that the company proved to own for this provider, in the form that `normalizeDomain` gives. */
export async function verifiedDomainsOf(tx: Tx, providerId: string): Promise<string[]> {
  const verified = await tx
    .select({ domain: ssoDomain.domain })
    .from(ssoDomain)
    .where(and(eq(ssoDomain.providerId, providerId), isNotNull(ssoDomain.verifiedAt)))
    .orderBy(asc(ssoDomain.domain))
  return verified.map(({ domain }) => domain)
}

const secretContext = (providerId: string) => `sso-provider:${providerId}:client-secret`

/** Encrypts a client secret for the row of its provider. `tx` is the transaction that stores it. */
export async function sealClientSecret(
  tx: Tx,
  deps: Deps,
  provider: { id: string; companyId: string },
  clientSecret: string,
): Promise<string> {
  const key = await companyKey(tx, deps.config.secretKey, provider.companyId)
  return encryptSecret(key, clientSecret, secretContext(provider.id))
}

/** The client secret of a provider that uses OpenID Connect. It goes to that provider, and nowhere else. */
export async function clientSecretOf(tx: Tx, deps: Deps, provider: ProviderRow): Promise<string> {
  const { id, companyId, oidcClientSecretEncrypted } = provider
  if (oidcClientSecretEncrypted === null) throw new Error('The provider has no client secret')
  const key = await companyKey(tx, deps.config.secretKey, companyId)
  return decryptSecret(key, oidcClientSecretEncrypted, secretContext(id))
}

/**
 * Ends the sessions that a provider opened and the sign-ins that were started there. The transaction holds the row of
 * the provider, by a change of it or `for update`. A sign-in that is finishing holds that row as well, so its session is
 * either there to be ended or never opened.
 */
export async function stopProvider(tx: Tx, providerId: string): Promise<void> {
  await tx
    .update(session)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(session.ssoProviderId, providerId), isNull(session.revokedAt)))
  await tx
    .update(ssoFlow)
    .set({ consumedAt: sql`now()` })
    .where(and(eq(ssoFlow.providerId, providerId), isNull(ssoFlow.consumedAt)))
}

/** The addresses of ours that an administrator gives to the identity provider. */
export function providerUrls(deps: Deps, { id, companyId }: { id: string; companyId: string }) {
  const base = `${deps.config.publicUrl.origin}/api/sso/${companyId}/${id}`
  return {
    entityId: `${base}/saml/metadata`,
    acsUrl: `${base}/saml/acs`,
    metadataUrl: `${base}/saml/metadata`,
    redirectUri: `${base}/oidc/callback`,
  }
}

const RSA_MIN_BITS = 2048

/** A certificate with which an identity provider signs. Its `id` is the SHA-256 of its DER form, in hexadecimal. */
export type SigningCertificate = { id: string; subject: string; expiresAt: string; pem: string }

/**
 * Reads one certificate in PEM, or returns null for anything else and for a key that can sign no response that we
 * accept: those are signed with RSA, and a short key can be broken.
 */
export function parseCertificate(text: string): SigningCertificate | null {
  // Only the first one would be read, and nothing would say so.
  if (text.split('-----BEGIN ').length !== 2) return null
  let certificate: X509Certificate
  let isStrong: boolean
  try {
    certificate = new X509Certificate(text)
    const { asymmetricKeyType, asymmetricKeyDetails } = certificate.publicKey
    isStrong = asymmetricKeyType === 'rsa' && (asymmetricKeyDetails?.modulusLength ?? 0) >= RSA_MIN_BITS
  } catch {
    return null
  }
  if (!isStrong) return null
  return {
    id: certificate.fingerprint256.replaceAll(':', '').toLowerCase(),
    subject: (certificate.subject ?? '').replaceAll('\n', ', '),
    expiresAt: certificate.validToDate.toISOString(),
    pem: certificate.toString(),
  }
}

/** The certificates of a SAML provider. Each was read by `parseCertificate` before it was stored. */
export function certificatesOf(provider: ProviderRow): SigningCertificate[] {
  return (provider.samlCertificates ?? []).map((pem) => {
    const certificate = parseCertificate(pem)
    if (!certificate) throw new Error('A stored certificate cannot be read')
    return certificate
  })
}
