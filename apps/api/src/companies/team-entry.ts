import { can } from '@reimbear/core'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { Tx } from '../db/client.ts'
import { memberView, team } from '../db/expense-schema.ts'

// The identity role makes members, and reaches two tables of the business for it: it reads which teams there are and who
// manages them, and writes the team of a person, whose own manager and substitute it can only take away. It may name no
// other column, so nothing here selects or inserts a whole row.

/**
 * Makes the other changes of the teams of a company, and of who is in them, wait until this transaction ends. Take it
 * before the settings of any person. The identity role may not lock the row of a team, so both roles use this.
 */
export async function lockTeams(tx: Tx, companyId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`reimbear.teams:${companyId}`}, 0))`)
}

/** Whether the company has this team, and has not archived it. */
export async function isOpenTeam(tx: Tx, companyId: string, teamId: string): Promise<boolean> {
  const found = await tx
    .select({ id: team.id })
    .from(team)
    .where(and(eq(team.companyId, companyId), eq(team.id, teamId), isNull(team.archivedAt)))
  return found.length > 0
}

/**
 * Puts someone who has just become a member into a team: the one that was named for them, or the team for newcomers when
 * none was, or when it was archived meanwhile. Without either, the person is in no team. Someone who was a member before
 * starts again like a new person: the team, the manager and the substitute that they had then count no more.
 *
 * For the identity role, in the transaction that makes the member and before its event. That role cannot keep a change
 * of a setting, so the event must hold the team that this returns: the history has it from nowhere else.
 */
export async function enterTeam(
  tx: Tx,
  input: { companyId: string; userId: string; teamId: string | null },
): Promise<string | null> {
  const { companyId, userId, teamId } = input
  await lockTeams(tx, companyId)
  const entered = await teamToEnter(tx, companyId, teamId)
  // The query builder would name every column of the table, and `excluded.team_id` counts as reading the column.
  await tx.execute(sql`
    insert into app.person_settings (company_id, user_id, team_id) values (${companyId}, ${userId}, ${entered})
    on conflict (company_id, user_id) do update
    set team_id = ${entered}, manager_id = null, substitute_id = null, substitute_from = null, substitute_until = null`)
  return entered
}

/**
 * The names of the team that someone enters if they join now, and of who approves for it. `approver` is null when the
 * team names nobody who can, or names that same person: nobody approves their own expenses. `userId` is null for
 * someone who has no account yet.
 */
export async function placeOf(
  tx: Tx,
  input: { companyId: string; userId: string | null; teamId: string | null },
): Promise<{ team: string | null; approver: string | null }> {
  const { companyId, userId, teamId } = input
  const entered = await teamToEnter(tx, companyId, teamId)
  if (entered === null) return { team: null, approver: null }
  const [found] = await tx
    .select({
      name: team.name,
      manager: { id: memberView.userId, name: memberView.name, roles: memberView.roles, active: memberView.active },
    })
    .from(team)
    .leftJoin(memberView, and(eq(memberView.companyId, team.companyId), eq(memberView.userId, team.managerId)))
    .where(and(eq(team.companyId, companyId), eq(team.id, entered)))
  const manager = found?.manager
  const approves = manager?.active && manager.id !== userId && can(manager.roles, 'report.approve')
  return { team: found?.name ?? null, approver: approves ? manager.name : null }
}

/** The team that was named, or the one for newcomers when none was or when it was archived meanwhile. */
async function teamToEnter(tx: Tx, companyId: string, teamId: string | null): Promise<string | null> {
  const isStillOpen = teamId !== null && (await isOpenTeam(tx, companyId, teamId))
  return isStillOpen ? teamId : teamForNewcomers(tx, companyId)
}

/** The database lets a company have one at most, and an archived team is not one. */
async function teamForNewcomers(tx: Tx, companyId: string): Promise<string | null> {
  const [found] = await tx
    .select({ id: team.id })
    .from(team)
    .where(and(eq(team.companyId, companyId), team.newcomers))
  return found?.id ?? null
}
