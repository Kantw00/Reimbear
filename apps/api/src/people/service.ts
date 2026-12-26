import { type Colleague, can } from '@reimbear/core'
import { and, asc, eq, isNull } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { stillAllowed } from '../auth/still-allowed.ts'
import { notFound } from '../business/ids.ts'
import { isOpenTeam, lockTeams } from '../companies/team-entry.ts'
import type { Tx } from '../db/client.ts'
import { memberView, personSettings, team } from '../db/expense-schema.ts'
import { type ManagerFrom, managerThatCounts, placedColleaguesOf } from '../db/people.ts'
import { recordSettingChange } from '../db/setting-changes.ts'
import { canonicalUuid } from '../db/uuid.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'

export type Named = { userId: string; name: string }

/** The days are written YYYY-MM-DD, and both are part of the absence. */
export type Substitute = NonNullable<Colleague['substitute']>

export type Person = Named & {
  roles: Colleague['roles']
  teamId: string | null
  /** The manager who counts: the one chosen for this person, else the one of their team. */
  managerId: string | null
  managerFrom: ManagerFrom
  /** Whether the manager can decide on the reports of this person. Without a manager, it is false. */
  managerValid: boolean
  substitute: Substitute | null
}

/** Someone who goes from one team to another. Null stands for none. */
export type Move = { userId: string; from: string | null; to: string | null }

export type OwnSettings = {
  manager: Named | null
  substitute: (Named & Substitute) | null
  readingSeen: boolean
}

/** The members of the company, by name. Those who left are not among them. */
export async function listPeople(tx: Tx): Promise<Person[]> {
  const colleagues = new Map((await placedColleaguesOf(tx)).map((colleague) => [colleague.userId, colleague]))
  const members = await tx
    .select({ userId: memberView.userId, name: memberView.name })
    .from(memberView)
    .where(eq(memberView.active, true))
    .orderBy(asc(memberView.name), asc(memberView.userId))
  return members.flatMap(({ userId, name }) => {
    const colleague = colleagues.get(userId)
    if (!colleague) return []
    const { roles, teamId, managerId, managerFrom, substitute } = colleague
    const managerValid = managerId !== null && canDecide(colleagues.get(managerId))
    return [{ userId, name, roles, teamId, managerId, managerFrom, managerValid, substitute }]
  })
}

/** Those who can be a manager or a substitute, by name. */
export async function listApprovers(tx: Tx): Promise<Named[]> {
  const people = await listPeople(tx)
  return people.filter(({ roles }) => can(roles, 'report.approve')).map(({ userId, name }) => ({ userId, name }))
}

/** What a member has chosen or was given, with the names of the others. */
export async function ownSettings(tx: Tx, member: Member): Promise<OwnSettings> {
  const [found] = await tx
    .select({ row: personSettings, teamManagerId: team.managerId })
    .from(personSettings)
    .leftJoin(team, and(eq(team.companyId, personSettings.companyId), eq(team.id, personSettings.teamId)))
    .where(ofPerson(member.companyId, member.userId))
  if (!found) return { manager: null, substitute: null, readingSeen: false }
  const { row, teamManagerId } = found
  const { managerId } = managerThatCounts({ ...row, teamManagerId })
  const substitute = substituteOf(row)
  return {
    manager: managerId === null ? null : await named(tx, managerId),
    substitute: substitute && { ...(await named(tx, substitute.userId)), ...substitute },
    readingSeen: row.readingSeenAt !== null,
  }
}

/**
 * Gives a member another manager or another team, or none. Without a manager of their own, the one of their team counts.
 * What is undefined stays as it is.
 */
export async function changePerson(
  deps: Deps,
  member: Member,
  input: { userId: string; managerId?: string | null | undefined; teamId?: string | null | undefined },
): Promise<Person> {
  const { companyId, userId: actorId } = member
  const userId = canonicalUuid(input.userId, 'The user id')
  const managerId = input.managerId && canonicalUuid(input.managerId, 'The manager id')
  const teamId = input.teamId && canonicalUuid(input.teamId, 'The team id')
  return withCompany(deps.db, companyId, async (tx) => {
    if (teamId !== undefined) await lockTeams(tx, companyId)
    if (!(await isMember(tx, userId))) throw notFound()
    const older = await lockSettings(tx, companyId, userId)
    await stillAllowed(tx, member, 'member.manage')
    if (managerId && !(await canReplace(tx, userId, managerId))) throw new ApiError(422, 'MANAGER_NOT_ALLOWED')
    if (teamId && !(await isOpenTeam(tx, companyId, teamId))) throw new ApiError(422, 'UNKNOWN_TEAM')

    const next = {
      managerId: managerId === undefined ? older.managerId : managerId,
      teamId: teamId === undefined ? older.teamId : teamId,
    }
    const managerChanges = next.managerId !== older.managerId
    const teamChanges = next.teamId !== older.teamId
    if (managerChanges || teamChanges) {
      await tx.update(personSettings).set(next).where(ofPerson(companyId, userId))
    }
    const person = (await listPeople(tx)).find((listed) => listed.userId === userId)
    if (!person) throw notFound()
    if (managerChanges) {
      const change = { before: { managerId: older.managerId }, after: { managerId: next.managerId } }
      await recordSettingChange(tx, deps, { companyId, actorId, area: 'manager', targetId: userId, ...change })
    }
    if (teamChanges) await recordMoves(tx, deps, member, [{ userId, from: older.teamId, to: next.teamId }])
    // The log was one more thing to wait for.
    await stillAllowed(tx, member, 'member.manage')
    return person
  })
}

/**
 * Keeps who moved from which team to which, in one change. Its target is the team that they enter, or the one that they
 * leave for none. Give the people who enter or leave one team, and call it last in the transaction.
 */
export async function recordMoves(
  tx: Tx,
  deps: Deps,
  { companyId, userId: actorId }: Member,
  moves: readonly Move[],
): Promise<void> {
  const teamId = moves[0]?.to ?? moves[0]?.from
  if (!teamId) return
  await recordSettingChange(tx, deps, {
    companyId,
    actorId,
    area: 'team',
    targetId: teamId,
    before: { people: moves.map(({ userId, from }) => ({ userId, teamId: from })) },
    after: { people: moves.map(({ userId, to }) => ({ userId, teamId: to })) },
  })
}

/** Names who approves for a member while they are away, or nobody. */
export async function setSubstitute(deps: Deps, member: Member, input: Substitute | null): Promise<OwnSettings> {
  const { companyId, userId } = member
  const substitute = input && { ...input, userId: canonicalUuid(input.userId, 'The id of the substitute') }
  return withCompany(deps.db, companyId, async (tx) => {
    const older = substituteOf(await lockSettings(tx, companyId, userId))
    await stillAllowed(tx, member, 'report.approve')
    if (substitute && !(await canReplace(tx, userId, substitute.userId))) {
      throw new ApiError(422, 'SUBSTITUTE_NOT_ALLOWED')
    }

    const isSame =
      older?.userId === substitute?.userId && older?.from === substitute?.from && older?.until === substitute?.until
    if (!isSame) {
      await tx
        .update(personSettings)
        .set({
          substituteId: substitute?.userId ?? null,
          substituteFrom: substitute?.from ?? null,
          substituteUntil: substitute?.until ?? null,
        })
        .where(ofPerson(companyId, userId))
    }
    const settings = await ownSettings(tx, member)
    if (!isSame) {
      const change = { before: { substitute: older }, after: { substitute } }
      await recordSettingChange(tx, deps, {
        companyId,
        actorId: userId,
        area: 'substitute',
        targetId: userId,
        ...change,
      })
      // The log was one more thing to wait for.
      await stillAllowed(tx, member, 'report.approve')
    }
    return settings
  })
}

/** What a person who left was the manager of: until someone else is named there, anyone who can approve does. */
export type Orphaned = { teams: number; people: number }

/**
 * How many teams name this person as their manager, without the archived ones, and for how many members that manager
 * counts, chosen for them or by their team.
 */
export async function managedBy(tx: Tx, companyId: string, userId: string): Promise<Orphaned> {
  const teams = await tx.$count(
    team,
    and(eq(team.companyId, companyId), eq(team.managerId, userId), isNull(team.archivedAt)),
  )
  const people = (await placedColleaguesOf(tx)).filter(({ active, managerId }) => active && managerId === userId)
  return { teams, people: people.length }
}

/** Whether someone can decide on reports: a member with the right to approve. */
export function canDecide(person: Pick<Colleague, 'active' | 'roles'> | undefined): boolean {
  return person?.active === true && can(person.roles, 'report.approve')
}

/** Whether `otherId` can decide in place of a person, or on what they spent. */
async function canReplace(tx: Tx, userId: string, otherId: string): Promise<boolean> {
  return otherId !== userId && (await isApprover(tx, otherId))
}

/** Whether a person can decide on reports now. */
export async function isApprover(tx: Tx, userId: string): Promise<boolean> {
  const [person] = await tx
    .select({ active: memberView.active, roles: memberView.roles })
    .from(memberView)
    .where(eq(memberView.userId, userId))
  return canDecide(person)
}

async function isMember(tx: Tx, userId: string): Promise<boolean> {
  const [found] = await tx.select({ active: memberView.active }).from(memberView).where(eq(memberView.userId, userId))
  return found?.active ?? false
}

async function named(tx: Tx, userId: string): Promise<Named> {
  const [found] = await tx.select({ name: memberView.name }).from(memberView).where(eq(memberView.userId, userId))
  if (!found) throw new Error('A person of the settings was not found')
  return { userId, name: found.name }
}

/** Makes the other changes of the settings of a person wait, and returns the settings as they are now. */
async function lockSettings(tx: Tx, companyId: string, userId: string): Promise<typeof personSettings.$inferSelect> {
  // There has to be a row to lock: without one, two first changes would both start from nothing.
  await tx.insert(personSettings).values({ companyId, userId }).onConflictDoNothing()
  const [row] = await tx.select().from(personSettings).where(ofPerson(companyId, userId)).for('no key update')
  if (!row) throw new Error('The settings of a person were not found')
  return row
}

const ofPerson = (companyId: string, userId: string) =>
  and(eq(personSettings.companyId, companyId), eq(personSettings.userId, userId))

function substituteOf(row: typeof personSettings.$inferSelect): Substitute | null {
  const { substituteId, substituteFrom, substituteUntil } = row
  if (substituteId === null || substituteFrom === null || substituteUntil === null) return null
  return { userId: substituteId, from: substituteFrom, until: substituteUntil }
}
