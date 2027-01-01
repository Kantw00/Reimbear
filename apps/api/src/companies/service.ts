import { randomUUID } from 'node:crypto'
import { type AnyCountry, type DistanceUnit, type Role, type TaxMode, type TimeZone, timeZoneOf } from '@reimbear/core'
import { and, asc, count, desc, eq, gt, isNotNull, isNull, lt, ne, type SQL, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { LogCheck } from '../audit/log.ts'
import { createVerifiedAccount, findAccount } from '../auth/accounts.ts'
import { type EmailAddress, parseEmail } from '../auth/email-address.ts'
import type { Member } from '../auth/guard.ts'
import { parseName } from '../auth/names.ts'
import { askForPasswordLink, companiesThroughProvider } from '../auth/password-links.ts'
import { hashPassword, passwordProblem } from '../auth/passwords.ts'
import type { NewSession, SessionInfo } from '../auth/sessions.ts'
import { stillAllowed } from '../auth/still-allowed.ts'
import { hashToken, newToken, sameSecret } from '../auth/tokens.ts'
import { authCompany, authUser, invitation, membership, ssoDomain, ssoProvider, totp } from '../db/auth-schema.ts'
import type { Tx } from '../db/client.ts'
import { auditEvent, companySettings } from '../db/schema.ts'
import { canonicalUuid } from '../db/uuid.ts'
import { lockCompany, withCompany, withPerson } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { errorCode } from '../error-code.ts'
import { ApiError, sqlstateOf } from '../errors.ts'
import type { Locale } from '../jobs/email.ts'
import { tellNewDeciders } from '../people/bank-accounts.ts'
import { managedBy, type Orphaned } from '../people/service.ts'
import { raiseAlert } from '../security/alerts.ts'
import { differences } from '../settings/change.ts'
import { type InvitationLog, withinInvitationLimits } from './invitation-limits.ts'
import { takeInvitation } from './invitations.ts'
import { type CompanyStart, requireTimeZone, type StartingSettings, startingSettings } from './start.ts'
import { isOpenTeam, placeOf } from './team-entry.ts'

/** Who changes something, and in which company. */
type Actor = Pick<Member, 'companyId' | 'userId'>

const INVARIANTS = {
  RB001: 'LAST_ADMIN',
  RB002: 'EMERGENCY_ADMIN_REQUIRED',
  RB003: 'SSO_NOT_TESTED',
} as const

/**
 * The refusal that an error of `withCompany` stands for, when the database refused a change at commit because the
 * company would no longer have what every company keeps.
 */
export function invariantCode(error: unknown): (typeof INVARIANTS)[keyof typeof INVARIANTS] | undefined {
  const state = sqlstateOf(error)
  return state !== undefined && Object.hasOwn(INVARIANTS, state)
    ? INVARIANTS[state as keyof typeof INVARIANTS]
    : undefined
}

/** Runs a change that the database checks at commit, and answers 409 when it refuses. */
async function keepingInvariants<T>(change: Promise<T>): Promise<T> {
  try {
    return await change
  } catch (error) {
    const code = invariantCode(error)
    throw code ? new ApiError(409, code) : error
  }
}

function validName(value: string): string {
  const name = parseName(value)
  if (name === null) throw new ApiError(400, 'INVALID_REQUEST')
  return name
}

function validEmail(value: string): EmailAddress {
  const email = parseEmail(value)
  if (email === null) throw new ApiError(400, 'INVALID_REQUEST')
  return email
}

/** Hashes a new password, or refuses one that is too weak for the person of this address. */
async function hashNewPassword(password: string, email: EmailAddress): Promise<string> {
  if (passwordProblem(password, email.address)) throw new ApiError(422, 'WEAK_PASSWORD')
  return hashPassword(password)
}

function required<T>(row: T | undefined): T {
  if (row === undefined) throw new Error('A row that every company has was not found')
  return row
}

// ---------------------------------------------------------------------------------------------------------------------
// Companies
// ---------------------------------------------------------------------------------------------------------------------

type NewCompany = CompanyStart & { name: string }

async function hasCompany(on: Tx | Deps['authDb']): Promise<boolean> {
  return (await on.select({ id: authCompany.id }).from(authCompany).limit(1)).length > 0
}

export async function setupState(deps: Deps): Promise<{ setupNeeded: boolean; signups: 'closed' | 'open' }> {
  return { setupNeeded: !(await hasCompany(deps.authDb)), signups: deps.config.signups }
}

/**
 * Makes the first company of the installation and its administrator, whose address counts as verified: the setup token
 * proves control of the server, and email may not work yet.
 */
export async function setUp(
  deps: Deps,
  input: CompanyStart & { token: string; companyName: string; name: string; email: string; password: string },
): Promise<{ companyId: string; session: NewSession }> {
  if (!sameSecret(input.token, deps.config.setupToken)) throw new ApiError(403, 'SETUP_TOKEN_INVALID')
  const settings = startingSettings(input)
  const companyName = validName(input.companyName)
  const name = validName(input.name)
  const email = validEmail(input.email)

  const companyId = randomUUID()
  const session = await withCompany(deps.authDb, companyId, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('reimbear.setup', 0))`)
    if (await hasCompany(tx)) throw new ApiError(409, 'ALREADY_SET_UP')
    const passwordHash = await hashNewPassword(input.password, email)
    const account = await createVerifiedAccount(tx, { email, name, locale: input.locale, passwordHash })
    // Someone signed up with the address and proved it. The account keeps its password, and its owner signs in with it.
    if (!account) throw new ApiError(409, 'ACCOUNT_EXISTS')
    const opened = await deps.sessions.create(tx, { userId: account.id, method: 'password' })
    await foundCompany(tx, deps, { companyId, name: companyName, settings, userId: account.id })
    return opened
  })
  return { companyId, session }
}

const COMPANIES_PER_PERSON = { name: 'companies:person', max: 5, windowSeconds: 86_400 }

export async function createCompany(deps: Deps, userId: string, input: NewCompany): Promise<{ id: string }> {
  const name = validName(input.name)
  const settings = startingSettings(input)
  const { allowed, retryAfter } = await deps.limiter.hit(COMPANIES_PER_PERSON, userId)
  if (!allowed) throw new ApiError(429, 'RATE_LIMITED', { retryAfter })
  const companyId = randomUUID()
  await withCompany(deps.authDb, companyId, (tx) => foundCompany(tx, deps, { companyId, name, settings, userId }))
  return { id: companyId }
}

/**
 * Makes a company, and the person its administrator with emergency access. Call it last in the `withCompany` transaction
 * of the new id: it ends with the event.
 */
async function foundCompany(
  tx: Tx,
  deps: Deps,
  input: { companyId: string; name: string; settings: StartingSettings; userId: string },
): Promise<void> {
  const { companyId, name, settings, userId } = input
  const roles: Role[] = ['admin']
  await requireTimeZone(tx, settings.timeZone)
  await tx.insert(authCompany).values({ id: companyId, name })
  await tx.insert(membership).values({ companyId, userId, roles, emergencyAccess: true, origin: 'founder' })
  await tx.insert(companySettings).values({ companyId, ...settings })
  await deps.audit.recordEvent(tx, { companyId, actorId: userId, action: 'company.created', data: { userId, roles } })
}

type CompanySummary = { id: string; name: string; roles: Role[]; ssoRequired: boolean }

/** The companies that a session can open. One of an identity provider opens the company of that provider alone. */
export async function listCompanies(deps: Deps, session: SessionInfo): Promise<CompanySummary[]> {
  const { userId, ssoCompanyId } = session
  return withPerson(deps.authDb, userId, (tx) =>
    tx
      .select({
        id: authCompany.id,
        name: authCompany.name,
        roles: membership.roles,
        ssoRequired: companySettings.ssoRequired,
      })
      .from(membership)
      .innerJoin(authCompany, eq(authCompany.id, membership.companyId))
      .innerJoin(companySettings, eq(companySettings.companyId, membership.companyId))
      .where(
        and(
          eq(membership.userId, userId),
          isNull(membership.removedAt),
          ssoCompanyId === null ? undefined : eq(membership.companyId, ssoCompanyId),
        ),
      )
      .orderBy(asc(authCompany.name), asc(authCompany.id)),
  )
}

type CurrentCompany = CompanySummary & {
  country: AnyCountry
  currency: string
  timeZone: TimeZone
  distanceUnit: DistanceUnit
  taxMode: TaxMode
  locale: Locale
  memberId: string
}

/** The company of the request. The identity role owns its name, and may not read what is said of it, such as its country. */
export async function currentCompany(deps: Deps, member: Member): Promise<CurrentCompany> {
  const { companyId, memberId, roles } = member
  const [names, settings] = await Promise.all([
    withCompany(deps.authDb, companyId, (tx) =>
      tx.select({ name: authCompany.name }).from(authCompany).where(eq(authCompany.id, companyId)),
    ),
    withCompany(deps.db, companyId, (tx) =>
      tx
        .select({
          country: companySettings.country,
          currency: companySettings.currency,
          timeZone: companySettings.timeZone,
          distanceUnit: companySettings.distanceUnit,
          taxMode: companySettings.taxMode,
          locale: companySettings.locale,
          ssoRequired: companySettings.ssoRequired,
        })
        .from(companySettings)
        .where(eq(companySettings.companyId, companyId)),
    ),
  ])
  const { name } = required(names[0])
  const current = required(settings[0])
  return { id: companyId, name, ...current, timeZone: timeZoneOf(current), memberId, roles }
}

/** Changes what the identity role owns of a company. A value that is already the right one is not a change. */
export async function changeCompany(
  deps: Deps,
  actor: Actor,
  input: { name?: string; ssoRequired?: boolean },
): Promise<void> {
  const { companyId, userId: actorId } = actor
  const { ssoRequired } = input
  const name = input.name === undefined ? undefined : validName(input.name)
  await keepingInvariants(
    withCompany(deps.authDb, companyId, async (tx) => {
      await lockCompany(tx, companyId)
      await stillAllowed(tx, actor, 'settings.manage')
      const events: { action: string; data?: Record<string, unknown> }[] = []
      if (name !== undefined) {
        const renamed = await tx
          .update(authCompany)
          .set({ name })
          .where(and(eq(authCompany.id, companyId), ne(authCompany.name, name)))
          .returning({ id: authCompany.id })
        if (renamed.length > 0) events.push({ action: 'company.renamed' })
      }
      if (ssoRequired !== undefined && ssoRequired !== (await isSsoRequired(tx, companyId))) {
        if (ssoRequired) await checkSsoCanBeRequired(tx, companyId)
        await tx.update(companySettings).set({ ssoRequired }).where(eq(companySettings.companyId, companyId))
        await raiseAlert(tx, deps.outbox, { companyId, kind: 'sso-changed' })
        events.push({ action: 'sso.required-changed', data: { ssoRequired } })
      }
      for (const event of events) await deps.audit.recordEvent(tx, { companyId, actorId, ...event })
    }),
  )
  deps.outbox.dispatchSoon()
}

async function isSsoRequired(tx: Tx, companyId: string): Promise<boolean> {
  const [settings] = await tx
    .select({ ssoRequired: companySettings.ssoRequired })
    .from(companySettings)
    .where(eq(companySettings.companyId, companyId))
  return required(settings).ssoRequired
}

/**
 * Refuses unless someone could still sign in without the provider, and the provider is known to work. The database
 * checks the same at commit, except the password and the second factor of the emergency administrator.
 */
async function checkSsoCanBeRequired(tx: Tx, companyId: string): Promise<void> {
  const [administrator] = await tx
    .select({ id: membership.id })
    .from(membership)
    .innerJoin(authUser, eq(authUser.id, membership.userId))
    .innerJoin(totp, eq(totp.userId, membership.userId))
    .where(
      and(
        eq(membership.companyId, companyId),
        isNull(membership.removedAt),
        membership.emergencyAccess,
        isNotNull(authUser.passwordHash),
        isNotNull(totp.confirmedAt),
      ),
    )
    .limit(1)
  if (!administrator) throw new ApiError(409, 'EMERGENCY_ADMIN_REQUIRED')

  const [provider] = await tx
    .select({ id: ssoProvider.id })
    .from(ssoProvider)
    .innerJoin(ssoDomain, eq(ssoDomain.providerId, ssoProvider.id))
    .where(
      and(
        eq(ssoProvider.companyId, companyId),
        ssoProvider.enabled,
        eq(ssoProvider.testedVersion, ssoProvider.configVersion),
        isNotNull(ssoDomain.verifiedAt),
      ),
    )
    .limit(1)
  if (!provider) throw new ApiError(409, 'SSO_NOT_TESTED')
}

type SettingsChange = { locale?: Locale; timeZone?: string; distanceUnit?: DistanceUnit }

/**
 * Changes what the business role owns of a company. The country and the currency never change, because the old amounts
 * would change their meaning.
 *
 * With a new time zone, every day that is written down stays: that of an expense, of an entry that was exported and of
 * the validation of its export. The rest is a moment, and is shown in the new zone. So a report that is reviewed and not
 * exported yet can move to the day before or after, and with it to another month or year of the accounts. Nothing is
 * erased earlier because of the change: see the view `app.retention_rule`.
 */
export async function changeSettings(deps: Deps, actor: Actor, input: SettingsChange): Promise<void> {
  const { companyId, userId: actorId } = actor
  await withCompany(deps.db, companyId, async (tx) => {
    const [stored] = await tx
      .select()
      .from(companySettings)
      .where(eq(companySettings.companyId, companyId))
      .for('no key update')
    const before = required(stored)
    await stillAllowed(tx, actor, 'settings.manage')
    const { timeZone, ...others } = input
    const sent = { ...others, ...(timeZone !== undefined && { timeZone: await requireTimeZone(tx, timeZone) }) }
    const now = { ...before, timeZone: timeZoneOf(before) }
    const change = differences(now, sent)?.after
    if (!change) return
    const moved = change.timeZone !== undefined && { timeZoneChanged: true }
    await tx
      .update(companySettings)
      .set({ ...change, ...moved })
      .where(eq(companySettings.companyId, companyId))
    await deps.audit.recordEvent(tx, { companyId, actorId, action: 'company.settings-changed', data: change })
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------------------------------------------------

/** A member who was not removed, with what the person can sign in with. */
const activeMember = {
  id: membership.id,
  userId: membership.userId,
  name: authUser.name,
  email: authUser.email,
  roles: membership.roles,
  emergencyAccess: membership.emergencyAccess,
  origin: membership.origin,
  hasSecondFactor: sql<boolean>`${isNotNull(totp.confirmedAt)}`,
  hasPassword: sql<boolean>`${isNotNull(authUser.passwordHash)}`,
  joinedAt: membership.createdAt,
}

function selectActiveMembers(tx: Tx, companyId: string, condition?: SQL) {
  return tx
    .select(activeMember)
    .from(membership)
    .innerJoin(authUser, eq(authUser.id, membership.userId))
    .leftJoin(totp, eq(totp.userId, membership.userId))
    .where(and(eq(membership.companyId, companyId), isNull(membership.removedAt), condition))
    .orderBy(asc(authUser.name), asc(membership.id))
}

export async function listMembers(deps: Deps, companyId: string) {
  return withCompany(deps.authDb, companyId, (tx) => selectActiveMembers(tx, companyId))
}

/**
 * Removes a member. They stay the manager of the teams and the people that name them, who are left without someone to
 * approve for them: the answer says how many, so that someone else is named at once.
 */
export async function removeMember(deps: Deps, actor: Actor, memberId: string): Promise<Orphaned> {
  const userId = await changeMember(deps, actor, memberId, 'remove')
  return withCompany(deps.db, actor.companyId, (tx) => managedBy(tx, actor.companyId, userId))
}

/**
 * Changes the roles or the emergency access of a member, or removes the member, and returns the id of the person.
 * Emergency access ends with the role of administrator, and so do the invitations that the person sent: one could be for
 * another address of their own. A value that is already the right one is not a change.
 *
 * `expectedRoles` are those that the administrator saw. When they are others by now, nothing changes: a colleague chose
 * them meanwhile, and the whole list of roles would take their place.
 */
export async function changeMember(
  deps: Deps,
  actor: Actor,
  memberId: string,
  change: { roles?: Role[]; expectedRoles?: Role[]; emergencyAccess?: boolean } | 'remove',
): Promise<string> {
  const { companyId, userId: actorId } = actor
  const person = await keepingInvariants(
    withCompany(deps.authDb, companyId, async (tx) => {
      await lockCompany(tx, companyId)
      await stillAllowed(tx, actor, 'member.manage')
      const [target] = await selectActiveMembers(tx, companyId, eq(membership.id, memberId))
      if (!target) throw new ApiError(404, 'NOT_FOUND')

      const isRemoved = change === 'remove'
      const asked = isRemoved ? {} : change
      if (asked.expectedRoles && !sameRoles(asked.expectedRoles, target.roles)) {
        throw new ApiError(409, 'CHANGED_MEANWHILE')
      }
      const roles = asked.roles ?? target.roles
      const wasAdmin = target.roles.includes('admin')
      const isAdmin = !isRemoved && roles.includes('admin')
      if (asked.emergencyAccess && !(isAdmin && target.hasPassword && target.hasSecondFactor)) {
        throw new ApiError(422, 'EMERGENCY_NEEDS_PASSWORD')
      }
      const emergencyAccess = isAdmin && (asked.emergencyAccess ?? target.emergencyAccess)
      const rolesChange = !sameRoles(roles, target.roles)
      const emergencyChanges = emergencyAccess !== target.emergencyAccess
      if (!isRemoved && !rolesChange && !emergencyChanges) return target.userId

      await checkAdministratorsStay(tx, companyId, memberId, {
        losesAdmin: wasAdmin && !isAdmin,
        losesEmergencyAccess: target.emergencyAccess && !emergencyAccess,
      })
      // Before the membership: an acceptance under way takes the two in this order.
      const revoked = wasAdmin && !isAdmin ? await revokeInvitationsOf(tx, companyId, target.userId) : []
      await tx
        .update(membership)
        .set({ roles, emergencyAccess, removedAt: isRemoved ? sql`now()` : null })
        .where(eq(membership.id, memberId))

      if (isAdmin && !wasAdmin) await raiseAlert(tx, deps.outbox, { companyId, kind: 'admin-added' })
      if (wasAdmin && !isAdmin) {
        await raiseAlert(tx, deps.outbox, { companyId, kind: 'admin-removed', alsoTo: target.userId })
      }
      // Whoever has emergency access can sign in without the provider that the company requires.
      if (emergencyChanges) await raiseAlert(tx, deps.outbox, { companyId, kind: 'sso-changed' })

      const { userId } = target
      for (const targetId of revoked) {
        const data = { invitedBy: userId }
        await deps.audit.recordEvent(tx, { companyId, actorId, action: 'invitation.revoked', targetId, data })
      }
      const record = (action: string, data: Record<string, unknown>) =>
        deps.audit.recordEvent(tx, { companyId, actorId, action, targetId: target.id, data: { userId, ...data } })
      if (isRemoved) {
        await record('member.removed', { roles })
        return userId
      }
      if (rolesChange) await record('member.roles-changed', { previousRoles: target.roles, roles })
      if (emergencyChanges) await record('member.emergency-access-changed', { emergencyAccess })
      return userId
    }),
  )
  await tellOfWaitingAccounts(deps, companyId)
  deps.outbox.dispatchSoon()
  return person
}

/**
 * A bank account may wait for people who can confirm it no more. The change of the member is made and stays: what fails
 * here is done by the reminders within the hour.
 */
async function tellOfWaitingAccounts(deps: Deps, companyId: string): Promise<void> {
  try {
    await withCompany(deps.db, companyId, (tx) => tellNewDeciders(tx, deps, companyId))
  } catch (error) {
    deps.log.error({ code: errorCode(error) }, 'Nobody could be told of the bank accounts that wait')
  }
}

function sameRoles(a: readonly Role[], b: readonly Role[]): boolean {
  return a.length === b.length && a.every((role) => b.includes(role))
}

/** Refuses to take away the last administrator, or the last one with emergency access where the company needs one. */
async function checkAdministratorsStay(
  tx: Tx,
  companyId: string,
  memberId: string,
  { losesAdmin, losesEmergencyAccess }: { losesAdmin: boolean; losesEmergencyAccess: boolean },
): Promise<void> {
  if (!losesAdmin && !losesEmergencyAccess) return
  const others = await tx
    .select({ emergencyAccess: membership.emergencyAccess })
    .from(membership)
    .where(
      and(
        eq(membership.companyId, companyId),
        ne(membership.id, memberId),
        isNull(membership.removedAt),
        sql`'admin' = any (${membership.roles})`,
      ),
    )
  if (losesAdmin && others.length === 0) throw new ApiError(409, 'LAST_ADMIN')
  if (!losesEmergencyAccess || others.some((other) => other.emergencyAccess)) return
  if (await isSsoRequired(tx, companyId)) throw new ApiError(409, 'EMERGENCY_ADMIN_REQUIRED')
}

// ---------------------------------------------------------------------------------------------------------------------
// Invitations
// ---------------------------------------------------------------------------------------------------------------------

const MAX_PENDING_INVITATIONS = 1_000

const inSevenDays = sql<Date>`now() + interval '7 days'`

const isOpen = and(isNull(invitation.acceptedAt), isNull(invitation.revokedAt))
const isPending = and(isOpen, gt(invitation.expiresAt, sql`now()`))

/** The pending invitations of a company. `invitedBy` is the name of the person, as in the activity log. */
export async function listInvitations(deps: Deps, companyId: string) {
  return withCompany(deps.authDb, companyId, (tx) =>
    tx
      .select({
        id: invitation.id,
        email: invitation.emailNormalized,
        roles: invitation.roles,
        teamId: invitation.teamId,
        expiresAt: invitation.expiresAt,
        invitedBy: authUser.name,
      })
      .from(invitation)
      .leftJoin(authUser, eq(authUser.id, invitation.invitedBy))
      .where(and(eq(invitation.companyId, companyId), isPending))
      .orderBy(asc(invitation.emailNormalized)),
  )
}

/**
 * Invites an address, in place of an older invitation for it, into a team if one is named. The token is in the email and
 * nowhere else: whoever invites cannot accept for someone else.
 */
export async function invite(
  deps: Deps,
  actor: Actor,
  input: { email: string; roles: Role[]; teamId?: string | null },
  log: InvitationLog,
): Promise<{ id: string }> {
  const { companyId, userId: actorId } = actor
  const { roles, teamId = null } = input
  const email = validEmail(input.email)
  const send = async (tx: Tx, isEmailed: boolean) => {
    // Two invitations at once would each count without the other, and could be for one address.
    await lockCompany(tx, companyId)
    await stillAllowed(tx, actor, 'member.manage')
    // Before the look at the members: this waits for an acceptance under way, which makes a member.
    await tx
      .update(invitation)
      .set({ revokedAt: sql`now()` })
      .where(and(eq(invitation.companyId, companyId), eq(invitation.emailNormalized, email.normalized), isOpen))
    const [member] = await selectActiveMembers(tx, companyId, eq(authUser.emailNormalized, email.normalized))
    if (member) throw new ApiError(409, 'ALREADY_A_MEMBER')
    if (teamId !== null && !(await isOpenTeam(tx, companyId, teamId))) throw new ApiError(422, 'UNKNOWN_TEAM')
    const [pending] = await tx
      .select({ count: count() })
      .from(invitation)
      .where(and(eq(invitation.companyId, companyId), isPending))
    if (required(pending).count >= MAX_PENDING_INVITATIONS) throw new ApiError(409, 'TOO_MANY_INVITATIONS')

    const { token, hash } = newToken()
    const locale = await invitationLocale(tx, companyId, email.normalized)
    const [created] = await tx
      .insert(invitation)
      .values({
        companyId,
        emailNormalized: email.normalized,
        roles,
        tokenHash: hash,
        invitedBy: actorId,
        locale,
        teamId,
        expiresAt: inSevenDays,
      })
      .returning({ id: invitation.id })
    const { id: invitationId } = required(created)
    if (isEmailed) await queueInvitation(tx, deps, actor, { to: email.address, locale, token })
    await deps.audit.recordEvent(tx, {
      companyId,
      actorId,
      action: 'invitation.created',
      targetId: invitationId,
      data: { roles, ...(teamId !== null && { teamId: teamId.toLowerCase() }) },
    })
    return invitationId
  }
  const id = await withinInvitationLimits(deps, { companyId, address: email.normalized, log }, (isEmailed) =>
    withCompany(deps.authDb, companyId, (tx) => send(tx, isEmailed)),
  )
  deps.outbox.dispatchSoon()
  return { id }
}

/** Sends a pending invitation again, for seven new days. The link that was sent before stops working. */
export async function resendInvitation(
  deps: Deps,
  actor: Actor,
  invitationId: string,
  log: InvitationLog,
): Promise<void> {
  const { companyId, userId: actorId } = actor
  const ofInvitation = and(eq(invitation.companyId, companyId), eq(invitation.id, invitationId), isPending)
  const [found] = await withCompany(deps.authDb, companyId, (tx) =>
    tx.select({ address: invitation.emailNormalized }).from(invitation).where(ofInvitation),
  )
  if (!found) throw new ApiError(404, 'NOT_FOUND')
  const send = async (tx: Tx, isEmailed: boolean) => {
    await lockCompany(tx, companyId)
    await stillAllowed(tx, actor, 'member.manage')
    const { token, hash } = newToken()
    const [renewed] = await tx
      .update(invitation)
      .set({ tokenHash: hash, expiresAt: inSevenDays })
      .where(ofInvitation)
      .returning({ to: invitation.emailNormalized })
    if (!renewed) throw new ApiError(404, 'NOT_FOUND')
    const locale = await invitationLocale(tx, companyId, renewed.to)
    await tx.update(invitation).set({ locale }).where(eq(invitation.id, invitationId))
    if (isEmailed) await queueInvitation(tx, deps, actor, { ...renewed, locale, token })
    await deps.audit.recordEvent(tx, { companyId, actorId, action: 'invitation.resent', targetId: invitationId })
  }
  await withinInvitationLimits(deps, { companyId, ...found, log }, (isEmailed) =>
    withCompany(deps.authDb, companyId, (tx) => send(tx, isEmailed)),
  )
  deps.outbox.dispatchSoon()
}

export async function cancelInvitation(deps: Deps, actor: Actor, invitationId: string): Promise<void> {
  const { companyId, userId: actorId } = actor
  await withCompany(deps.authDb, companyId, async (tx) => {
    await lockCompany(tx, companyId)
    await stillAllowed(tx, actor, 'member.manage')
    const revoked = await tx
      .update(invitation)
      .set({ revokedAt: sql`now()` })
      .where(and(eq(invitation.companyId, companyId), eq(invitation.id, invitationId), isPending))
      .returning({ id: invitation.id })
    if (revoked.length === 0) throw new ApiError(404, 'NOT_FOUND')
    await deps.audit.recordEvent(tx, { companyId, actorId, action: 'invitation.revoked', targetId: invitationId })
  })
}

/** Revokes the pending invitations that a person sent, and returns their ids. */
async function revokeInvitationsOf(tx: Tx, companyId: string, userId: string): Promise<string[]> {
  const revoked = await tx
    .update(invitation)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(invitation.companyId, companyId), eq(invitation.invitedBy, userId), isPending))
    .returning({ id: invitation.id })
  return revoked.map(({ id }) => id)
}

async function companyLocale(tx: Tx, companyId: string): Promise<Locale> {
  const [settings] = await tx
    .select({ locale: companySettings.locale })
    .from(companySettings)
    .where(eq(companySettings.companyId, companyId))
  return required(settings).locale
}

/** The language of the person when the address has an account that is theirs, else the one of the company. */
async function invitationLocale(tx: Tx, companyId: string, normalized: string): Promise<Locale> {
  const account = await findAccount(tx, normalized)
  return account?.verified ? account.locale : companyLocale(tx, companyId)
}

async function queueInvitation(
  tx: Tx,
  deps: Deps,
  { companyId, userId }: Actor,
  { to, locale, token }: { to: string; locale: Locale; token: string },
): Promise<void> {
  const [names] = await tx
    .select({ companyName: authCompany.name, inviterName: authUser.name })
    .from(authCompany)
    .innerJoin(authUser, eq(authUser.id, userId))
    .where(eq(authCompany.id, companyId))
  // Browsers send no fragment to a server, so the token reaches no log on the way.
  const link = `${deps.config.publicUrl.origin}/invitation#company=${companyId}&token=${token}`
  await deps.outbox.queueEmail(tx, { to, locale, template: 'invitation', data: { ...required(names), link } })
}

/**
 * The pending invitation of a token, with the account of its address if that account is verified. Both are read by one
 * statement: read one after the other, they could show an acceptance half done.
 */
async function findInvitation(tx: Tx, companyId: string, token: string) {
  const [found] = await tx
    .select({
      id: invitation.id,
      companyId: invitation.companyId,
      email: invitation.emailNormalized,
      teamId: invitation.teamId,
      companyName: authCompany.name,
      accountId: authUser.id,
      hasPassword: sql<boolean>`${isNotNull(authUser.passwordHash)}`,
    })
    .from(invitation)
    .innerJoin(authCompany, eq(authCompany.id, invitation.companyId))
    .leftJoin(
      authUser,
      and(eq(authUser.emailNormalized, invitation.emailNormalized), isNotNull(authUser.emailVerifiedAt)),
    )
    .where(and(eq(invitation.companyId, companyId), eq(invitation.tokenHash, hashToken(token)), isPending))
  if (!found) throw new ApiError(410, 'INVITATION_GONE')
  return found
}

/**
 * What the person who follows the link of an invitation is shown before accepting: also the names of the team that they
 * will enter and of who approves for it, or null.
 */
export async function inspectInvitation(
  deps: Deps,
  { companyId, token }: { companyId: string; token: string },
): Promise<{
  companyName: string
  email: string
  accountExists: boolean
  needsPassword: boolean
  team: string | null
  approver: string | null
}> {
  const { place, ...found } = await withCompany(deps.authDb, companyId, async (tx) => {
    const found = await findInvitation(tx, companyId, token)
    return { ...found, place: await placeOf(tx, { companyId, userId: found.accountId, teamId: found.teamId }) }
  })
  const { companyName, email, accountId } = found
  return {
    companyName,
    email,
    accountExists: accountId !== null,
    needsPassword: await needsPassword(deps, found),
    ...place,
  }
}

/**
 * Whether the invited person has an account that this company opens only once it has a password: it came by the single
 * sign-on of another company, or of this one before it stopped, and this one is not entered through a provider now.
 */
async function needsPassword(
  deps: Deps,
  { companyId, email, accountId, hasPassword }: Awaited<ReturnType<typeof findInvitation>>,
): Promise<boolean> {
  if (accountId === null || hasPassword) return false
  return !(await companiesThroughProvider(deps, { id: accountId, emailNormalized: email })).has(companyId)
}

/** Sends a link to choose a first password to the invited address, whose account has none. */
export async function sendPasswordLink(
  deps: Deps,
  { companyId, token }: { companyId: string; token: string },
): Promise<void> {
  const found = await withCompany(deps.authDb, companyId, (tx) => findInvitation(tx, companyId, token))
  if (!(await needsPassword(deps, found))) throw new ApiError(409, 'PASSWORD_NOT_NEEDED')
  const { allowed, retryAfter } = await askForPasswordLink(deps, found.email, found.companyId)
  if (!allowed) throw new ApiError(429, 'RATE_LIMITED', { retryAfter })
}

type Acceptance = {
  companyId: string
  token: string
  email: string
  name?: string
  password?: string
  locale?: Locale
}

/**
 * Accepts an invitation. The token proves control of the mailbox, which is enough to make an account and not to use one
 * that exists: for that, `session` must be a full session of its owner. Returns the session of a new account, else null.
 */
export async function acceptInvitation(
  deps: Deps,
  session: SessionInfo | null,
  input: Acceptance,
): Promise<NewSession | null> {
  const companyId = canonicalUuid(input.companyId, 'The company id')
  const email = validEmail(input.email)
  const opened = await withCompany(deps.authDb, companyId, async (tx) => {
    const found = await findInvitation(tx, companyId, input.token)
    if (found.email !== email.normalized) throw new ApiError(403, 'INVITATION_FOR_ANOTHER_ADDRESS')

    let userId = found.accountId
    let newSession: NewSession | null = null
    if (userId !== null) {
      checkSessionOf(userId, companyId, session)
    } else {
      userId = await createInvitedAccount(tx, companyId, email, input)
      // The address got a verified account a moment ago. If that was not by this invitation, its owner signs in.
      if (userId === null) {
        await findInvitation(tx, companyId, input.token)
        throw new ApiError(401, 'SIGN_IN_REQUIRED')
      }
      newSession = await deps.sessions.create(tx, { userId, method: 'password' })
    }
    const member = await takeInvitation(tx, deps, { companyId, invitationId: found.id, userId })
    if (!member) throw new ApiError(410, 'INVITATION_GONE')
    return newSession
  })
  deps.outbox.dispatchSoon()
  return opened
}

/** Refuses unless the session is a full one of this person, and not one of the identity provider of another company. */
function checkSessionOf(userId: string, companyId: string, session: SessionInfo | null): void {
  if (!session || session.method === 'password') throw new ApiError(401, 'SIGN_IN_REQUIRED')
  if (session.userId !== userId) throw new ApiError(403, 'INVITATION_FOR_ANOTHER_ADDRESS')
  if (session.ssoCompanyId !== null && session.ssoCompanyId !== companyId) {
    throw new ApiError(403, 'SSO_SESSION_OTHER_COMPANY')
  }
}

/** Makes the account of an invited person, or returns null when a verified account has the address by now. */
async function createInvitedAccount(
  tx: Tx,
  companyId: string,
  email: EmailAddress,
  input: Acceptance,
): Promise<string | null> {
  if (input.name === undefined || input.password === undefined) throw new ApiError(422, 'NAME_AND_PASSWORD_REQUIRED')
  const name = validName(input.name)
  // Hashed only now, when the token is known to be right: it is a lot of work to do for anyone who asks.
  const passwordHash = await hashNewPassword(input.password, email)
  const locale = input.locale ?? (await companyLocale(tx, companyId))
  return (await createVerifiedAccount(tx, { email, name, locale, passwordHash }))?.id ?? null
}

// ---------------------------------------------------------------------------------------------------------------------
// Activity log
// ---------------------------------------------------------------------------------------------------------------------

const actor = alias(authUser, 'actor')

/**
 * A page of the activity log, newest first, from before the event numbered `before`. Events hold ids, and the names are
 * those of now: null for what no longer exists. Beside the name of a person is their address, which tells them from
 * someone who took the same name.
 */
export async function listEvents(deps: Deps, companyId: string, page: { before?: number; limit: number }) {
  const targetIs = (id: typeof membership.id | typeof invitation.id | typeof ssoProvider.id | typeof ssoDomain.id) =>
    sql`${auditEvent.targetId} = ${id}::text`
  return withCompany(deps.authDb, companyId, (tx) =>
    tx
      .select({
        seq: auditEvent.seq,
        occurredAt: auditEvent.occurredAt,
        actorId: auditEvent.actorId,
        actorName: actor.name,
        actorEmail: actor.email,
        action: auditEvent.action,
        targetId: auditEvent.targetId,
        targetName: sql<string | null>`coalesce(
          ${authUser.name}, ${invitation.emailNormalized}, ${ssoProvider.name}, ${ssoDomain.domain}
        )`,
        targetEmail: authUser.email,
        data: auditEvent.data,
      })
      .from(auditEvent)
      .leftJoin(actor, eq(actor.id, auditEvent.actorId))
      .leftJoin(membership, targetIs(membership.id))
      .leftJoin(authUser, eq(authUser.id, membership.userId))
      .leftJoin(invitation, targetIs(invitation.id))
      .leftJoin(ssoProvider, targetIs(ssoProvider.id))
      .leftJoin(ssoDomain, targetIs(ssoDomain.id))
      .where(
        and(
          eq(auditEvent.companyId, companyId),
          page.before === undefined ? undefined : lt(auditEvent.seq, page.before),
        ),
      )
      .orderBy(desc(auditEvent.seq))
      .limit(page.limit),
  )
}

export async function checkEvents(deps: Deps, companyId: string): Promise<LogCheck> {
  return withCompany(deps.db, companyId, (tx) => deps.audit.verifyLog(tx))
}
