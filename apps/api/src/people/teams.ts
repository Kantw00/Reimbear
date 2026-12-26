import { and, asc, count, eq, inArray, isNull, ne, type SQL, sql } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { stillAllowed } from '../auth/still-allowed.ts'
import { notFound } from '../business/ids.ts'
import { requirePlace } from '../business/limits.ts'
import { lockTeams } from '../companies/team-entry.ts'
import type { Tx } from '../db/client.ts'
import { memberView, personSettings, team } from '../db/expense-schema.ts'
import { recordSettingChange } from '../db/setting-changes.ts'
import { canonicalUuid } from '../db/uuid.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { differences, wasMadeBy } from '../settings/change.ts'
import { lineOf, optionalLine } from '../settings/schemas.ts'
import { canDecide, isApprover, type Move, type Named, recordMoves } from './service.ts'

/** Archived ones included. */
const MOST_TEAMS = 500
const NAME_LENGTH = 100

export type Team = {
  id: string
  name: string
  manager: Named | null
  /** Whether the manager can decide on reports. Without a manager, it is false. */
  managerValid: boolean
  /** How many people are in it, without those who left the company. */
  members: number
  /** Whether people who join without a team named enter it. */
  newcomers: boolean
}

export type NewTeam = { id: string; name: string; managerId?: string | null; newcomers?: boolean }
export type TeamChange = { name?: string; managerId?: string | null; newcomers?: boolean; archived?: boolean }

/** The teams that are not archived, by name. */
export async function listTeams(tx: Tx, companyId: string): Promise<Team[]> {
  return selectTeams(tx, companyId, isNull(team.archivedAt))
}

/** Makes a team, once: `isNew` is false when the same person made it before under the same id. */
export async function createTeam(deps: Deps, member: Member, input: NewTeam): Promise<{ isNew: boolean; team: Team }> {
  const { companyId, userId: actorId } = member
  const id = canonicalUuid(input.id, 'The team id')
  const after = {
    name: lineOf(input.name, NAME_LENGTH),
    managerId: input.managerId ? canonicalUuid(input.managerId, 'The manager id') : null,
    newcomers: input.newcomers ?? false,
  }
  return withCompany(deps.db, companyId, async (tx) => {
    await lockTeams(tx, companyId)
    await stillAllowed(tx, member, 'member.manage')
    const isThere = (await rowOf(tx, companyId, id)) !== undefined
    if (await wasMadeBy(tx, member, { area: 'team', id, isThere })) {
      return { isNew: false, team: await teamWith(tx, companyId, id) }
    }
    await requirePlace(tx, team, eq(team.companyId, companyId), { of: companyId, most: MOST_TEAMS })
    await requireFreeName(tx, companyId, after.name, id)
    await requireApprover(tx, after.managerId)
    const older = after.newcomers ? await endNewcomers(tx, companyId) : null
    await tx.insert(team).values({ id, companyId, ...after })

    const made = await teamWith(tx, companyId, id)
    if (older !== null) await recordNewcomersEnd(tx, deps, member, older)
    await recordSettingChange(tx, deps, { companyId, actorId, area: 'team', targetId: id, before: null, after })
    // The log was one more thing to wait for.
    await stillAllowed(tx, member, 'member.manage')
    return { isNew: true, team: made }
  })
}

/**
 * Changes a team, archives it or brings it back. Only a team without people is archived, and it is for newcomers no
 * more. The one that is made for newcomers takes the place of the one that was.
 */
export async function changeTeam(deps: Deps, member: Member, teamId: string, input: TeamChange): Promise<Team> {
  const { companyId, userId: actorId } = member
  const id = canonicalUuid(teamId, 'The team id')
  const { archived } = input
  const sent = {
    name: optionalLine(input.name, NAME_LENGTH),
    managerId: input.managerId && canonicalUuid(input.managerId, 'The manager id'),
    newcomers: input.newcomers ?? (archived ? false : undefined),
    archived,
  }
  return withCompany(deps.db, companyId, async (tx) => {
    await lockTeams(tx, companyId)
    await stillAllowed(tx, member, 'member.manage')
    const row = await rowOf(tx, companyId, id)
    if (!row) throw notFound()
    const { name, managerId, newcomers } = row
    const current = { name, managerId, newcomers, archived: row.archivedAt !== null }
    const change = differences(current, sent)
    if (!change) return teamWith(tx, companyId, id)

    const next = { ...current, ...change.after }
    if (next.archived && next.newcomers) throw new ApiError(400, 'INVALID_REQUEST')
    if (!next.archived) await requireFreeName(tx, companyId, next.name, id)
    if (change.after.managerId) await requireApprover(tx, change.after.managerId)
    const isLeft = !change.after.archived || (await teamWith(tx, companyId, id)).members === 0
    if (!isLeft) throw new ApiError(409, 'TEAM_NOT_EMPTY')
    const older = change.after.newcomers ? await endNewcomers(tx, companyId) : null
    const { archived: isArchived, ...fields } = change.after
    await tx
      .update(team)
      .set({ ...fields, ...(isArchived !== undefined && { archivedAt: isArchived ? sql`now()` : null }) })
      .where(and(eq(team.companyId, companyId), eq(team.id, id)))

    const changed = await teamWith(tx, companyId, id)
    if (older !== null) await recordNewcomersEnd(tx, deps, member, older)
    await recordSettingChange(tx, deps, { companyId, actorId, area: 'team', targetId: id, ...change })
    // The log was one more thing to wait for.
    await stillAllowed(tx, member, 'member.manage')
    return changed
  })
}

/** Moves people into a team, from whichever they are in, and takes others out of it. */
export async function setTeamMembers(
  deps: Deps,
  member: Member,
  teamId: string,
  input: { add: readonly string[]; remove: readonly string[] },
): Promise<Team> {
  const { companyId } = member
  const id = canonicalUuid(teamId, 'The team id')
  const canonical = (userId: string) => canonicalUuid(userId, 'The user id')
  const [add, remove] = [new Set(input.add.map(canonical)), new Set(input.remove.map(canonical))]
  if ([...add].some((userId) => remove.has(userId))) throw new ApiError(400, 'INVALID_REQUEST')
  const userIds = [...add, ...remove]
  return withCompany(deps.db, companyId, async (tx) => {
    await lockTeams(tx, companyId)
    const row = await rowOf(tx, companyId, id)
    if (!row || row.archivedAt !== null) throw notFound()
    if (!(await areMembers(tx, companyId, userIds))) throw new ApiError(422, 'UNKNOWN_PERSON')
    const older = await lockPeople(tx, companyId, userIds)
    await stillAllowed(tx, member, 'member.manage')

    const moves = older
      .filter(({ userId, teamId: from }) => (add.has(userId) ? from !== id : from === id))
      .map(({ userId, teamId: from }): Move => ({ userId, from, to: add.has(userId) ? id : null }))
    for (const to of [id, null]) {
      const moved = moves.filter((move) => move.to === to).map((move) => move.userId)
      if (moved.length > 0) await tx.update(personSettings).set({ teamId: to }).where(ofPeople(companyId, moved))
    }
    const changed = await teamWith(tx, companyId, id)
    await recordMoves(tx, deps, member, moves)
    // The log was one more thing to wait for.
    await stillAllowed(tx, member, 'member.manage')
    return changed
  })
}

async function selectTeams(tx: Tx, companyId: string, condition: SQL): Promise<Team[]> {
  const members = tx
    .select({ teamId: personSettings.teamId, count: count().as('members') })
    .from(personSettings)
    .innerJoin(
      memberView,
      and(eq(memberView.companyId, personSettings.companyId), eq(memberView.userId, personSettings.userId)),
    )
    .where(and(eq(personSettings.companyId, companyId), eq(memberView.active, true)))
    .groupBy(personSettings.teamId)
    .as('members')
  const rows = await tx
    .select({
      id: team.id,
      name: team.name,
      newcomers: team.newcomers,
      manager: { userId: memberView.userId, name: memberView.name, active: memberView.active, roles: memberView.roles },
      members: members.count,
    })
    .from(team)
    .leftJoin(memberView, and(eq(memberView.companyId, team.companyId), eq(memberView.userId, team.managerId)))
    .leftJoin(members, eq(members.teamId, team.id))
    .where(and(eq(team.companyId, companyId), condition))
    .orderBy(asc(sql`lower(${team.name})`), asc(team.id))
  return rows.map(({ manager, ...row }) => ({
    ...row,
    members: row.members ?? 0,
    manager: manager && { userId: manager.userId, name: manager.name },
    managerValid: canDecide(manager ?? undefined),
  }))
}

async function teamWith(tx: Tx, companyId: string, id: string): Promise<Team> {
  const [found] = await selectTeams(tx, companyId, eq(team.id, id))
  if (!found) throw new Error('A team that was read before was not found')
  return found
}

async function rowOf(tx: Tx, companyId: string, id: string) {
  const [row] = await tx
    .select()
    .from(team)
    .where(and(eq(team.companyId, companyId), eq(team.id, id)))
  return row
}

/** Compares as the unique index of the database does. */
async function requireFreeName(tx: Tx, companyId: string, name: string, exceptId: string): Promise<void> {
  const taken = await tx.$count(
    team,
    and(
      eq(team.companyId, companyId),
      eq(sql`lower(${team.name})`, sql`lower(${name})`),
      isNull(team.archivedAt),
      ne(team.id, exceptId),
    ),
  )
  if (taken > 0) throw new ApiError(409, 'NAME_TAKEN')
}

async function requireApprover(tx: Tx, managerId: string | null): Promise<void> {
  if (managerId !== null && !(await isApprover(tx, managerId))) throw new ApiError(422, 'MANAGER_NOT_ALLOWED')
}

/** Leaves the company without a team for newcomers, and returns the one that was. */
async function endNewcomers(tx: Tx, companyId: string): Promise<string | null> {
  const [older] = await tx
    .update(team)
    .set({ newcomers: false })
    .where(and(eq(team.companyId, companyId), team.newcomers))
    .returning({ id: team.id })
  return older?.id ?? null
}

function recordNewcomersEnd(tx: Tx, deps: Deps, member: Member, targetId: string): Promise<void> {
  const { companyId, userId: actorId } = member
  const change = { before: { newcomers: true }, after: { newcomers: false } }
  return recordSettingChange(tx, deps, { companyId, actorId, area: 'team', targetId, ...change })
}

async function areMembers(tx: Tx, companyId: string, userIds: readonly string[]): Promise<boolean> {
  if (userIds.length === 0) return true
  const found = await tx
    .select({ userId: memberView.userId })
    .from(memberView)
    .where(
      and(eq(memberView.companyId, companyId), eq(memberView.active, true), inArray(memberView.userId, [...userIds])),
    )
  return found.length === userIds.length
}

/** Makes the other changes of the settings of these people wait, and returns the settings by the id of the person. */
async function lockPeople(tx: Tx, companyId: string, userIds: readonly string[]) {
  if (userIds.length === 0) return []
  await tx
    .insert(personSettings)
    .values(userIds.map((userId) => ({ companyId, userId })))
    .onConflictDoNothing()
  return tx
    .select({ userId: personSettings.userId, teamId: personSettings.teamId })
    .from(personSettings)
    .where(ofPeople(companyId, userIds))
    .orderBy(asc(personSettings.userId))
    .for('no key update')
}

const ofPeople = (companyId: string, userIds: readonly string[]) =>
  and(eq(personSettings.companyId, companyId), inArray(personSettings.userId, [...userIds]))
