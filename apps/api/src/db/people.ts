import type { Colleague } from '@reimbear/core'
import { and, eq } from 'drizzle-orm'
import type { Tx } from './client.ts'
import { memberView, personSettings, team } from './expense-schema.ts'

/** Where the manager who counts for a person comes from: chosen for them, or the one of their team. */
export type ManagerFrom = 'person' | 'team' | null

export type PlacedColleague = Colleague & { teamId: string | null; managerFrom: ManagerFrom }

/**
 * Everyone of the company of `tx`, as `approversOf` asks for them, each with the manager who counts. Those who left are
 * among them, and are not active: a report can still name them.
 */
export async function colleaguesOf(tx: Tx): Promise<Colleague[]> {
  return (await placedColleaguesOf(tx)).map(({ teamId, managerFrom, ...colleague }) => colleague)
}

/** The same, with the team of each, and where their manager comes from. */
export async function placedColleaguesOf(tx: Tx): Promise<PlacedColleague[]> {
  const people = await tx
    .select({
      userId: memberView.userId,
      active: memberView.active,
      roles: memberView.roles,
      teamId: personSettings.teamId,
      managerId: personSettings.managerId,
      teamManagerId: team.managerId,
      substituteId: personSettings.substituteId,
      from: personSettings.substituteFrom,
      until: personSettings.substituteUntil,
    })
    .from(memberView)
    .leftJoin(
      personSettings,
      and(eq(personSettings.companyId, memberView.companyId), eq(personSettings.userId, memberView.userId)),
    )
    .leftJoin(team, and(eq(team.companyId, personSettings.companyId), eq(team.id, personSettings.teamId)))
    .orderBy(memberView.userId)
  return people.map(({ userId, active, roles, teamId, managerId, teamManagerId, substituteId, from, until }) => ({
    userId,
    active,
    roles,
    teamId,
    ...managerThatCounts({ userId, managerId, teamManagerId }),
    // The database keeps the three together.
    substitute: substituteId !== null && from !== null && until !== null ? { userId: substituteId, from, until } : null,
  }))
}

/** The manager chosen for the person, else the one of their team, unless that is themself. */
export function managerThatCounts(person: { userId: string; managerId: string | null; teamManagerId: string | null }): {
  managerId: string | null
  managerFrom: ManagerFrom
} {
  const { userId, managerId, teamManagerId } = person
  if (managerId !== null) return { managerId, managerFrom: 'person' }
  if (teamManagerId !== null && teamManagerId !== userId) return { managerId: teamManagerId, managerFrom: 'team' }
  return { managerId: null, managerFrom: null }
}
