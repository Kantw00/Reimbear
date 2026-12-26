import type { Role } from '@reimbear/core'
import { bigint, boolean, customType, integer, pgSchema, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'

// The identity tables, reached by the role reimbear_auth. As in ./schema.ts, these declarations give queries their
// types and nothing else: the constraints, the grants and the policies are in ./migrations. The tables are not part of
// `Schema`, so identity queries use the query builder and never `db.query`.

const auth = pgSchema('auth')

const LOCALES = ['en', 'fr', 'de', 'it'] as const

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' })
const time = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })
const id = () => uuid('id').primaryKey().defaultRandom()
const createdAt = () => time('created_at').notNull().defaultNow()

/** A person, whatever companies they belong to. */
export const authUser = auth.table('user', {
  id: id(),
  email: text('email').notNull(),
  emailNormalized: text('email_normalized').notNull(),
  name: text('name').notNull(),
  locale: text('locale', { enum: LOCALES }).notNull().default('en'),
  emailVerifiedAt: time('email_verified_at'),
  passwordHash: text('password_hash'),
  passwordChangedAt: time('password_changed_at'),
  /** Set for an account that only used single sign-on, when it got its first password by a link. */
  passwordAddedAt: time('password_added_at'),
  createdAt: createdAt(),
})

export const authCompany = auth.table('company', {
  id: id(),
  name: text('name').notNull(),
  /** Written by the database alone. */
  membershipEpoch: bigint('membership_epoch', { mode: 'number' }).notNull().default(0),
  createdAt: createdAt(),
})

/** What a person is in a company. A member who was removed keeps the row, with `removedAt`. */
export const membership = auth.table('membership', {
  id: id(),
  companyId: uuid('company_id').notNull(),
  userId: uuid('user_id').notNull(),
  roles: text('roles').array().$type<Role[]>().notNull(),
  emergencyAccess: boolean('emergency_access').notNull().default(false),
  origin: text('origin', { enum: ['founder', 'invitation', 'sso'] }).notNull(),
  removedAt: time('removed_at'),
  createdAt: createdAt(),
})

export const invitation = auth.table('invitation', {
  id: id(),
  companyId: uuid('company_id').notNull(),
  emailNormalized: text('email_normalized').notNull(),
  roles: text('roles').array().$type<Role[]>().notNull(),
  tokenHash: bytea('token_hash').notNull(),
  invitedBy: uuid('invited_by'),
  locale: text('locale', { enum: LOCALES }).notNull(),
  /** The team that the person enters, as it was when they were invited: `enterTeam` looks it up again. */
  teamId: uuid('team_id'),
  expiresAt: time('expires_at').notNull(),
  acceptedAt: time('accepted_at'),
  acceptedBy: uuid('accepted_by'),
  revokedAt: time('revoked_at'),
  createdAt: createdAt(),
})

export const ssoProvider = auth.table('sso_provider', {
  id: id(),
  companyId: uuid('company_id').notNull(),
  kind: text('kind', { enum: ['saml', 'oidc'] }).notNull(),
  name: text('name').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  autoProvision: boolean('auto_provision').notNull().default(true),
  samlIdpEntityId: text('saml_idp_entity_id'),
  samlSsoUrl: text('saml_sso_url'),
  samlCertificates: text('saml_certificates').array(),
  samlRequireSigned: text('saml_require_signed', { enum: ['assertion', 'response', 'both'] }),
  samlEmailAttribute: text('saml_email_attribute'),
  samlNameAttribute: text('saml_name_attribute'),
  oidcIssuer: text('oidc_issuer'),
  oidcClientId: text('oidc_client_id'),
  oidcClientSecretEncrypted: text('oidc_client_secret_encrypted'),
  oidcEmailClaim: text('oidc_email_claim'),
  configVersion: integer('config_version').notNull().default(1),
  testedVersion: integer('tested_version'),
  testedAt: time('tested_at'),
  testedBy: uuid('tested_by'),
  createdBy: uuid('created_by'),
  createdAt: createdAt(),
  updatedAt: time('updated_at').notNull().defaultNow(),
})

export const ssoDomain = auth.table('sso_domain', {
  id: id(),
  providerId: uuid('provider_id').notNull(),
  companyId: uuid('company_id').notNull(),
  domain: text('domain').notNull(),
  challenge: text('challenge').notNull(),
  verifiedAt: time('verified_at'),
  lastCheckedAt: time('last_checked_at'),
  createdAt: createdAt(),
})

export const ssoIdentity = auth.table('sso_identity', {
  id: id(),
  providerId: uuid('provider_id').notNull(),
  subject: text('subject').notNull(),
  userId: uuid('user_id').notNull(),
  createdAt: createdAt(),
  lastSignInAt: time('last_sign_in_at'),
})

export const ssoFlow = auth.table('sso_flow', {
  id: id(),
  providerId: uuid('provider_id').notNull(),
  purpose: text('purpose', { enum: ['sign-in', 'test'] }).notNull(),
  configVersion: integer('config_version').notNull(),
  requestId: text('request_id'),
  stateHash: bytea('state_hash'),
  nonce: text('nonce'),
  pkceVerifierEncrypted: text('pkce_verifier_encrypted'),
  browserHash: bytea('browser_hash').notNull(),
  returnTo: text('return_to').notNull(),
  locale: text('locale', { enum: LOCALES }),
  startedBy: uuid('started_by'),
  createdAt: createdAt(),
  expiresAt: time('expires_at').notNull(),
  consumedAt: time('consumed_at'),
})

export const ssoAssertionSeen = auth.table(
  'sso_assertion_seen',
  {
    providerId: uuid('provider_id').notNull(),
    key: text('key').notNull(),
    expiresAt: time('expires_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.providerId, table.key] })],
)

export const session = auth.table('session', {
  id: id(),
  tokenHash: bytea('token_hash').notNull(),
  userId: uuid('user_id').notNull(),
  method: text('method', { enum: ['password', 'password+totp', 'password+recovery', 'saml', 'oidc'] }).notNull(),
  /** Set together, for a session that comes from a provider. The company is always the one of that provider. */
  ssoProviderId: uuid('sso_provider_id'),
  ssoCompanyId: uuid('sso_company_id'),
  failures: integer('failures').notNull().default(0),
  createdAt: createdAt(),
  lastSeenAt: time('last_seen_at').notNull().defaultNow(),
  idleExpiresAt: time('idle_expires_at').notNull(),
  absoluteExpiresAt: time('absolute_expires_at').notNull(),
  revokedAt: time('revoked_at'),
})

export const sessionEmergencyUse = auth.table('session_emergency_use', {
  sessionId: uuid('session_id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  usedAt: time('used_at').notNull().defaultNow(),
})

export const totp = auth.table('totp', {
  userId: uuid('user_id').primaryKey(),
  secretEncrypted: text('secret_encrypted').notNull(),
  confirmedAt: time('confirmed_at'),
  lastStep: bigint('last_step', { mode: 'number' }).notNull().default(0),
  createdAt: createdAt(),
})

export const recoveryCode = auth.table('recovery_code', {
  id: id(),
  userId: uuid('user_id').notNull(),
  codeHash: bytea('code_hash').notNull(),
  usedAt: time('used_at'),
  createdAt: createdAt(),
})

export const emailToken = auth.table('email_token', {
  tokenHash: bytea('token_hash').primaryKey(),
  userId: uuid('user_id').notNull(),
  purpose: text('purpose', { enum: ['verify-email', 'reset-password'] }).notNull(),
  expiresAt: time('expires_at').notNull(),
  usedAt: time('used_at'),
  createdAt: createdAt(),
})

/** Written only through `createRateLimiter`. */
export const rateLimit = auth.table('rate_limit', {
  key: text('key').primaryKey(),
  windowStart: time('window_start').notNull(),
  count: integer('count').notNull(),
  /** How many of them have no outcome yet. */
  pending: integer('pending').notNull().default(0),
})
