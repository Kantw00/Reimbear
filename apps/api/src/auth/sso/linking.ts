import type { Role } from '@reimbear/core'
import { and, eq } from 'drizzle-orm'
import { pendingInvitation, takeInvitation } from '../../companies/invitations.ts'
import { enterTeam } from '../../companies/team-entry.ts'
import { authCompany, authUser, membership, ssoIdentity } from '../../db/auth-schema.ts'
import type { Tx } from '../../db/client.ts'
import { companySettings } from '../../db/schema.ts'
import type { Deps } from '../../deps.ts'
import type { SsoRefusal } from '../../errors.ts'
import type { Locale } from '../../jobs/email.ts'
import { createVerifiedAccount, findAccount } from '../accounts.ts'
import { type EmailAddress, parseEmail } from '../email-address.ts'
import { parseName } from '../names.ts'
import { type ProviderRow, verifiedDomainsOf } from './providers.ts'

const SUBJECT_MAX_LENGTH = 512
const NAME_MAX_LENGTH = 200

/** What a provider says of the person who signs in, as it said it: only its signature was checked. */
export type SsoAssertion = { subject: string; email: unknown; emailVerified: unknown; name: string | null }

/** A sign-in that the rules refuse. Thrown inside `withCompany`, it undoes everything that the sign-in wrote. */
export class SsoRefused extends Error {
  override readonly name = 'SsoRefused'
  readonly code: SsoRefusal

  constructor(code: SsoRefusal) {
    super(code)
    this.code = code
  }
}

/**
 * Finds or makes the account of the person whom a provider vouches for, and makes sure that they are a member of its
 * company. Throws `SsoRefused` when they may not come in: let it leave the `withCompany` call, so that nobody who is
 * refused gets an account.
 *
 * `tx` is the `withCompany` transaction of the company of the provider, and `locale` the language in which the sign-in
 * was started, if it is known. Call `dispatchSoon` after the transaction. It ends with the events.
 */
export async function resolveSsoIdentity(
  tx: Tx,
  deps: Deps,
  provider: ProviderRow,
  assertion: SsoAssertion,
  locale: Locale | null,
): Promise<{ userId: string; created: boolean; linked: boolean }> {
  const { companyId } = provider
  const { subject } = assertion
  // Before anything is looked up: a provider has no say about an address outside its verified domains.
  const email = await acceptedAddress(tx, provider, assertion)

  const knownId = await personOf(tx, provider.id, subject)
  const person = knownId
    ? { userId: knownId, created: false, linked: false }
    : await linkPerson(tx, provider, { subject, email, name: assertion.name, locale })

  // The owner of an account that was there before is told that it can now be opened in another way.
  const isNewWayIn = person.linked && !person.created
  if (isNewWayIn) await queueLinkedEmail(tx, deps, companyId, person.userId)
  await joinCompany(tx, deps, provider, person.userId, email)
  if (isNewWayIn) {
    await deps.audit.recordEvent(tx, {
      companyId,
      actorId: person.userId,
      action: 'sso.identity-linked',
      targetId: provider.id,
    })
  }
  return person
}

/** Reads the address of an assertion, and refuses an assertion that this provider may not make. */
async function acceptedAddress(tx: Tx, provider: ProviderRow, assertion: SsoAssertion): Promise<EmailAddress> {
  const { subject, emailVerified } = assertion
  if (!isSubject(subject)) throw new SsoRefused('SUBJECT_INVALID')
  const email = parseEmail(assertion.email)
  if (!email) throw new SsoRefused('EMAIL_REQUIRED')
  // Many providers say nothing about it, and SAML attributes are text.
  if (emailVerified === false || emailVerified === 'false') throw new SsoRefused('EMAIL_NOT_VERIFIED_BY_PROVIDER')
  const domains = await verifiedDomainsOf(tx, provider.id)
  if (!domains.includes(email.domain)) throw new SsoRefused('EMAIL_DOMAIN_NOT_ALLOWED')
  return email
}

/**
 * Whether the database can store a subject exactly. It refuses the null character, and half of a surrogate pair would
 * be stored as a replacement character, which makes one subject of two.
 */
function isSubject(subject: string): boolean {
  if (subject.includes('\0') || !subject.isWellFormed()) return false
  // Characters are counted as code points, as the database counts them.
  const { length } = [...subject]
  return length >= 1 && length <= SUBJECT_MAX_LENGTH
}

/** The person whom a provider knows under a subject, or null. */
async function personOf(tx: Tx, providerId: string, subject: string): Promise<string | null> {
  const [identity] = await tx
    .select({ userId: ssoIdentity.userId })
    .from(ssoIdentity)
    .where(and(eq(ssoIdentity.providerId, providerId), eq(ssoIdentity.subject, subject)))
  return identity?.userId ?? null
}

/**
 * Links a subject that is seen for the first time to the verified account of the address, which is made if there is
 * none. An account that has the address and never verified it is not linked: it gives way.
 */
async function linkPerson(
  tx: Tx,
  provider: ProviderRow,
  input: { subject: string; email: EmailAddress; name: string | null; locale: Locale | null },
): Promise<{ userId: string; created: boolean; linked: boolean }> {
  const { subject, email } = input
  const created = await createVerifiedAccount(tx, {
    email,
    name: nameFor(input.name, email),
    locale: input.locale ?? (await companyLocale(tx, provider.companyId)),
    passwordHash: null,
  })
  const userId = created?.id ?? (await verifiedAccountId(tx, email))

  const [identity] = await tx
    .insert(ssoIdentity)
    .values({ providerId: provider.id, subject, userId })
    .onConflictDoNothing()
    .returning({ id: ssoIdentity.id })
  // Either this account has another subject at this provider, or a sign-in at the same moment made the same link.
  if (!identity && (await personOf(tx, provider.id, subject)) !== userId) throw new SsoRefused('SUBJECT_CHANGED')
  return { userId, created: created !== null, linked: identity !== undefined }
}

async function verifiedAccountId(tx: Tx, email: EmailAddress): Promise<string> {
  const account = await findAccount(tx, email.normalized)
  if (!account?.verified) throw new Error('The verified account of an address was not found')
  return account.id
}

/** The name of a new person: the asserted one if it can be shown, else what stands before the `@`. */
function nameFor(asserted: string | null, { address }: EmailAddress): string {
  const beforeAt = address.slice(0, address.lastIndexOf('@'))
  return parseName(cutName(asserted ?? '')) ?? cutName(beforeAt)
}

function cutName(name: string): string {
  // In the form that `parseName` measures: composing the characters afterwards could make the name longer again.
  return [...name.trim().normalize('NFC')].slice(0, NAME_MAX_LENGTH).join('')
}

async function companyLocale(tx: Tx, companyId: string): Promise<Locale> {
  const [settings] = await tx
    .select({ locale: companySettings.locale })
    .from(companySettings)
    .where(eq(companySettings.companyId, companyId))
  if (!settings) throw new Error('The company has no settings')
  return settings.locale
}

async function queueLinkedEmail(tx: Tx, deps: Deps, companyId: string, userId: string): Promise<void> {
  const [owner] = await tx
    .select({ to: authUser.email, locale: authUser.locale, companyName: authCompany.name })
    .from(authUser)
    .innerJoin(authCompany, eq(authCompany.id, companyId))
    .where(eq(authUser.id, userId))
  if (!owner) throw new Error('The owner of a linked account was not found')
  const { to, locale, companyName } = owner
  await deps.outbox.queueEmail(tx, { to, locale, template: 'sso-linked', data: { companyName } })
}

/** Makes sure that a person is an active member of the company of the provider, or refuses them. */
async function joinCompany(
  tx: Tx,
  deps: Deps,
  provider: ProviderRow,
  userId: string,
  email: EmailAddress,
): Promise<void> {
  const { companyId } = provider
  const [member] = await tx
    .select({ removedAt: membership.removedAt })
    .from(membership)
    .where(and(eq(membership.companyId, companyId), eq(membership.userId, userId)))
  if (member?.removedAt === null) return

  const invited = await pendingInvitation(tx, email.normalized)
  if (invited) {
    // The person may have a new address at the provider, and be invited under it. The word of the provider is enough only
    // while nobody else proved that the address is theirs: the invitation, with its roles, is for whoever did.
    const owner = await findAccount(tx, email.normalized)
    if (owner?.verified && owner.id !== userId) throw new SsoRefused('INVITATION_OF_ANOTHER_ACCOUNT')
    const vouchedAddress = email.normalized
    if (await takeInvitation(tx, deps, { companyId, invitationId: invited.id, userId, vouchedAddress })) return
    // It was used or revoked a moment ago, so the rules are applied again to what is there now.
    return joinCompany(tx, deps, provider, userId, email)
  }
  if (member) throw new SsoRefused('MEMBERSHIP_REMOVED')
  if (!provider.autoProvision) throw new SsoRefused('NOT_A_MEMBER')

  const roles: Role[] = ['employee']
  const [joined] = await tx
    .insert(membership)
    .values({ companyId, userId, roles, origin: 'sso' })
    .onConflictDoNothing({ target: [membership.companyId, membership.userId] })
    .returning({ id: membership.id })
  // The person became a member a moment ago, in another way.
  if (!joined) return joinCompany(tx, deps, provider, userId, email)
  const teamId = await enterTeam(tx, { companyId, userId, teamId: null })
  await deps.audit.recordEvent(tx, {
    companyId,
    actorId: userId,
    action: 'member.provisioned',
    targetId: joined.id,
    data: { roles, teamId },
  })
}
