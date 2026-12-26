import { randomUUID } from 'node:crypto'
import type { Role } from '@reimbear/core'
import { authCompany, authUser, membership, ssoDomain, ssoProvider } from '../../src/db/auth-schema.ts'
import type { Db } from '../../src/db/client.ts'
import { companySettings } from '../../src/db/schema.ts'
import type { Locale } from '../../src/jobs/email.ts'

// Identity rows for tests, written without the product. Each function takes a handle made from `superuserUrl`,
// because row-level security confines every role of the product to one company.

/** Adds a company with its settings, and returns its id. */
export async function insertCompany(superDb: Db, name: string, locale: Locale = 'en'): Promise<string> {
  const id = randomUUID()
  await superDb.insert(authCompany).values({ id, name })
  await superDb.insert(companySettings).values({ companyId: id, country: 'CH', currency: 'CHF', locale })
  return id
}

/** Adds a person whose address is verified. */
export async function insertPerson(superDb: Db, name: string): Promise<{ id: string; email: string }> {
  const id = randomUUID()
  const email = `${name.toLowerCase()}-${id}@acme.test`
  await superDb.insert(authUser).values({ id, name, email, emailNormalized: email, emailVerifiedAt: new Date() })
  return { id, email }
}

/** Makes a person a member of a company, and returns the id of the membership. */
export async function insertMember(
  superDb: Db,
  companyId: string,
  userId: string,
  roles: Role[],
  options: { emergencyAccess?: boolean; removedAt?: Date } = {},
): Promise<string> {
  const id = randomUUID()
  await superDb.insert(membership).values({ id, companyId, userId, roles, origin: 'invitation', ...options })
  return id
}

const CONFIGURATIONS = {
  saml: {
    samlIdpEntityId: 'https://idp.acme.test/metadata',
    samlSsoUrl: 'https://idp.acme.test/sso',
    samlCertificates: ['certificate'],
    samlRequireSigned: 'assertion',
  },
  oidc: { oidcIssuer: 'https://idp.acme.test', oidcClientId: 'reimbear', oidcClientSecretEncrypted: 'sealed' },
} satisfies Record<string, Partial<typeof ssoProvider.$inferInsert>>

/** Adds a provider, and returns its id. Unless told otherwise, it uses SAML, is enabled and was never tested. */
export async function insertProvider(
  superDb: Db,
  companyId: string,
  name: string,
  options: { kind?: 'saml' | 'oidc'; enabled?: boolean; testedVersion?: number } = {},
): Promise<string> {
  const id = randomUUID()
  const { kind = 'saml', ...others } = options
  await superDb.insert(ssoProvider).values({ id, companyId, name, kind, ...CONFIGURATIONS[kind], ...others })
  return id
}

/** Gives a provider a domain, verified or not. */
export async function insertDomain(
  superDb: Db,
  provider: { id: string; companyId: string },
  domain: string,
  options: { verified: boolean },
): Promise<void> {
  await superDb.insert(ssoDomain).values({
    providerId: provider.id,
    companyId: provider.companyId,
    domain,
    challenge: 'challenge',
    verifiedAt: options.verified ? new Date() : null,
  })
}

/**
 * Two companies. Ada is the administrator of A, with emergency access, and an employee of B. Bob is the only
 * administrator of B, without emergency access. A has the provider "Acme SSO", enabled and never tested, with the
 * verified domain `acme.test` and the unverified domain `pending.test`.
 */
export async function insertTwoCompanies(superDb: Db) {
  const [A, B] = [await insertCompany(superDb, 'Company A'), await insertCompany(superDb, 'Company B')]
  const [ada, bob] = [await insertPerson(superDb, 'Ada'), await insertPerson(superDb, 'Bob')]
  await insertMember(superDb, A, ada.id, ['admin'], { emergencyAccess: true })
  await insertMember(superDb, B, ada.id, ['employee'])
  await insertMember(superDb, B, bob.id, ['admin'])
  const provider = { id: await insertProvider(superDb, A, 'Acme SSO'), companyId: A }
  await insertDomain(superDb, provider, 'acme.test', { verified: true })
  await insertDomain(superDb, provider, 'pending.test', { verified: false })
  return { A, B, ada, bob, provider }
}
