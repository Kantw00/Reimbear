import { randomUUID } from 'node:crypto'
import type { Role } from '@reimbear/core'
import { asc, eq, sql } from 'drizzle-orm'
import { sessionCookieName } from '../../src/auth/cookies.ts'
import { type EmailAddress, parseEmail } from '../../src/auth/email-address.ts'
import { hashPassword } from '../../src/auth/passwords.ts'
import { hashRecoveryCode, newRecoveryCodes } from '../../src/auth/recovery-codes.ts'
import { createSessions, type SessionMethod } from '../../src/auth/sessions.ts'
import { hashToken, newToken } from '../../src/auth/tokens.ts'
import { newTotpSecret, sealTotpSecret } from '../../src/auth/totp.ts'
import { decryptSecret, deriveKey } from '../../src/crypto/secrets.ts'
import { authUser, invitation, recoveryCode, session, totp } from '../../src/db/auth-schema.ts'
import type { Db } from '../../src/db/client.ts'
import { companySettings } from '../../src/db/schema.ts'
import { sqlstateOf } from '../../src/errors.ts'
import type { EmailMessage, EmailTemplate, Locale } from '../../src/jobs/email.ts'
import { type AccountAction, type OutboxWork, outboxRow } from '../../src/jobs/outbox.ts'
import { key as masterKey, valid } from '../valid-env.ts'
import { insertCompany, insertDomain, insertMember, insertProvider } from './identity-rows.ts'

// People and companies as the product would have left them, for tests that act on them, and readers of the outbox. What
// is encrypted or hashed is so with the master key of `valid`. Each function takes a handle made from `superuserUrl`.

const MINUTE_MS = 60_000
const DAY_MS = 24 * 60 * MINUTE_MS

/** An address that the test knows to be valid. */
export function address(text: string): EmailAddress {
  const parsed = parseEmail(text)
  if (!parsed) throw new Error(`${text} is not an email address`)
  return parsed
}

/** Adds a company with its settings and no member. */
export async function seedCompany(
  superDb: Db,
  input: { name?: string; locale?: Locale } = {},
): Promise<{ id: string }> {
  return { id: await insertCompany(superDb, input.name ?? 'Acme', input.locale) }
}

/** Adds a person, whose address is verified unless `verified` is false. */
export async function seedPerson(
  superDb: Db,
  input: {
    email: string
    name?: string
    password?: string
    verified?: boolean
    secondFactor?: boolean
    locale?: Locale
  },
): Promise<{ id: string; email: string; totpSecret: Buffer | null; recoveryCodes: string[] }> {
  const id = randomUUID()
  const { address: email, normalized } = address(input.email)
  await superDb.insert(authUser).values({
    id,
    email,
    emailNormalized: normalized,
    name: input.name ?? 'Someone',
    locale: input.locale ?? 'en',
    emailVerifiedAt: input.verified === false ? null : new Date(),
    passwordHash: input.password === undefined ? null : await hashPassword(input.password),
  })
  if (!input.secondFactor) return { id, email, totpSecret: null, recoveryCodes: [] }

  const totpSecret = newTotpSecret()
  const recoveryCodes = newRecoveryCodes()
  const codeKey = deriveKey(masterKey, 'recovery-code')
  await superDb
    .insert(totp)
    .values({ userId: id, secretEncrypted: sealTotpSecret(masterKey, id, totpSecret), confirmedAt: new Date() })
  await superDb
    .insert(recoveryCode)
    .values(recoveryCodes.map((code) => ({ userId: id, codeHash: hashRecoveryCode(codeKey, code) })))
  return { id, email, totpSecret, recoveryCodes }
}

export async function seedMember(
  superDb: Db,
  companyId: string,
  userId: string,
  roles: Role[],
  options: { emergencyAccess?: boolean; removed?: boolean } = {},
): Promise<{ id: string }> {
  const { removed, ...others } = options
  const removedAt = removed ? { removedAt: new Date() } : {}
  return { id: await insertMember(superDb, companyId, userId, roles, { ...others, ...removedAt }) }
}

/** Invites an address, for seven days unless the invitation is `expired`. */
export async function seedInvitation(
  superDb: Db,
  companyId: string,
  email: string,
  roles: Role[],
  options: { expired?: boolean; revoked?: boolean } = {},
): Promise<{ id: string; token: string }> {
  const id = randomUUID()
  const { token, hash } = newToken()
  await superDb.insert(invitation).values({
    id,
    companyId,
    emailNormalized: address(email).normalized,
    roles,
    tokenHash: hash,
    locale: 'en',
    expiresAt: new Date(Date.now() + (options.expired ? -MINUTE_MS : 7 * DAY_MS)),
    revokedAt: options.revoked ? new Date() : null,
  })
  return { id, token }
}

/** Adds a provider: SAML, enabled, never tested and without a domain, unless told otherwise. */
export async function seedProvider(
  superDb: Db,
  companyId: string,
  input: { kind?: 'saml' | 'oidc'; tested?: boolean; verifiedDomain?: string; enabled?: boolean } = {},
): Promise<{ id: string }> {
  const { tested, verifiedDomain, ...options } = input
  const id = await insertProvider(superDb, companyId, 'Acme SSO', {
    ...options,
    ...(tested ? { testedVersion: 1 } : {}),
  })
  if (verifiedDomain !== undefined) {
    await insertDomain(superDb, { id, companyId }, verifiedDomain, { verified: true })
  }
  return { id }
}

/**
 * Makes single sign-on mandatory. The database refuses it unless the company has an administrator with emergency access,
 * and an enabled and tested provider with a verified domain.
 */
export async function requireSso(superDb: Db, companyId: string): Promise<void> {
  await superDb.update(companySettings).set({ ssoRequired: true }).where(eq(companySettings.companyId, companyId))
}

/**
 * Opens a session as the product does, moved back by `createdMinutesAgo` with its two ends, and last used one minute
 * ago. `cookie` is the value of the `Cookie` header, for the public URL of `valid`.
 */
export async function seedSession(
  superDb: Db,
  userId: string,
  method: SessionMethod,
  options: {
    sso?: { providerId: string; companyId: string }
    createdMinutesAgo?: number
    idleExpired?: boolean
    revoked?: boolean
  } = {},
): Promise<{ id: string; cookie: string }> {
  const { sso, createdMinutesAgo = 0, idleExpired, revoked } = options
  const { token } = await createSessions(superDb).create(superDb, { userId, method, ...(sso ? { sso } : {}) })
  const age = sql`make_interval(mins => ${createdMinutesAgo})`
  const [seeded] = await superDb
    .update(session)
    .set({
      createdAt: sql`${session.createdAt} - ${age}`,
      lastSeenAt: sql`now() - interval '1 minute'`,
      idleExpiresAt: idleExpired ? sql`now()` : sql`${session.idleExpiresAt} - ${age}`,
      absoluteExpiresAt: sql`${session.absoluteExpiresAt} - ${age}`,
      revokedAt: revoked ? sql`now()` : null,
    })
    .where(eq(session.tokenHash, hashToken(token)))
    .returning({ id: session.id })
  if (!seeded) throw new Error('The session was not written')
  return { id: seeded.id, cookie: `${sessionCookieName(new URL(valid.PUBLIC_URL))}=${token}` }
}

/** The content of every row of one kind ever written to the outbox, from the oldest change to the latest. */
async function queued<T>(superDb: Db, kind: (typeof outboxRow.$inferSelect)['kind']): Promise<T[]> {
  const outboxKey = deriveKey(masterKey, 'outbox')
  const rows = await superDb.select().from(outboxRow).where(eq(outboxRow.kind, kind)).orderBy(asc(outboxRow.createdAt))
  return rows.map((row) => JSON.parse(decryptSecret(outboxKey, row.payloadEncrypted, `outbox:${row.id}`)) as T)
}

/** Every email of a template ever written to the outbox, sent or not. */
export async function queuedEmails(superDb: Db, template: EmailTemplate): Promise<EmailMessage[]> {
  return (await queued<EmailMessage>(superDb, 'email')).filter((message) => message.template === template)
}

/** The recipients of every email of a template ever written to the outbox, sorted. */
export async function queuedTo(superDb: Db, template: EmailTemplate): Promise<string[]> {
  return (await queuedEmails(superDb, template)).map((message) => message.to).sort()
}

/** What happened to the account of a person according to the outbox, handled or not, in order. */
export async function queuedActions(superDb: Db, userId: string): Promise<AccountAction[]> {
  return (await queuedAccountEvents(superDb, userId)).map((event) => event.action)
}

/** The same with all that is told about each event. */
export async function queuedAccountEvents(superDb: Db, userId: string) {
  const events = await queued<Extract<OutboxWork, { kind: 'account-event' }>>(superDb, 'account-event')
  return events.filter((event) => event.userId === userId)
}

const DEADLOCK = '40P01'

/**
 * Empties the accounts, the companies and what waits to be sent. A server that runs its background work can still be
 * busy with the test before. It takes the same tables in another order, and PostgreSQL then ends one of the two.
 */
export async function emptyIdentity(superDb: Db): Promise<void> {
  for (let tries = 1; ; tries += 1) {
    try {
      await superDb.execute('truncate auth."user", auth.company, auth.outbox, auth.rate_limit cascade')
      return
    } catch (error) {
      if (sqlstateOf(error) !== DEADLOCK || tries === 5) throw error
    }
  }
}
