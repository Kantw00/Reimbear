import { api } from '../../../api/client.ts'
import { codeOf } from '../../../api/errors.ts'
import type { Company, Person, Team } from './company.ts'

/** One request, which the server makes whole or refuses. */
export type Change =
  | { kind: 'create-team'; team: Team }
  | { kind: 'change-team'; id: string; change: { name?: string; managerId?: string | null; newcomers?: true } }
  | { kind: 'enter-team'; id: string; people: string[] }
  | { kind: 'change-person'; id: string; change: { teamId?: string | null; managerId?: string | null } }
  | { kind: 'archive-team'; id: string }

/** The most people that one request moves. */
const PEOPLE_MAX = 500

/**
 * What has to be asked of the server to go from one company to the other. Teams come first, since people then enter
 * them, and a team is archived last, when it is empty.
 */
export function changesBetween(before: Company, after: Company): Change[] {
  const entering = new Map<string, string[]>()
  const people: Change[] = []
  for (const person of after.people) {
    const old = before.people.find(({ id }) => id === person.id)
    if (!old) continue
    const change = changeOfPerson(old, person)
    if (change.teamId && change.managerId === undefined) {
      entering.set(change.teamId, [...(entering.get(change.teamId) ?? []), person.id])
    } else if (Object.keys(change).length > 0) people.push({ kind: 'change-person', id: person.id, change })
  }
  return [
    ...after.teams.flatMap((team) => {
      const old = before.teams.find(({ id }) => id === team.id)
      return old ? changeOfTeam(old, team) : [{ kind: 'create-team', team } as const]
    }),
    ...[...entering].flatMap(([id, all]) =>
      chunksOf(all, PEOPLE_MAX).map((some) => ({ kind: 'enter-team', id, people: some }) as const),
    ),
    ...people,
    ...before.teams
      .filter(({ id }) => !after.teams.some((team) => team.id === id))
      .map(({ id }) => ({ kind: 'archive-team', id }) as const),
  ]
}

function changeOfPerson(old: Person, { teamId, ownManagerId }: Person) {
  return {
    ...(teamId !== old.teamId && { teamId }),
    ...(ownManagerId !== old.ownManagerId && { managerId: ownManagerId }),
  }
}

function changeOfTeam(old: Team, { id, name, managerId, newcomers }: Team): Change[] {
  const change = {
    ...(name !== old.name && { name }),
    ...(managerId !== old.managerId && { managerId }),
    // The team that received them until now stops by itself.
    ...(newcomers && !old.newcomers && { newcomers }),
  }
  return Object.keys(change).length > 0 ? [{ kind: 'change-team', id, change }] : []
}

function chunksOf<T>(all: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(all.length / size) }, (_, index) => all.slice(index * size, (index + 1) * size))
}

/** Sends the changes one after the other, and stops at the first refusal. Gives its code, or null when all are made. */
export async function sendChanges(changes: readonly Change[]): Promise<string | null> {
  for (const change of changes) {
    const { error, response } = await send(change)
    if (error !== undefined || !response.ok) return codeOf(error)
  }
  return null
}

function send(change: Change) {
  switch (change.kind) {
    case 'create-team': {
      const { id, name, managerId, newcomers } = change.team
      return api.POST('/api/teams', { body: { id, name, managerId, newcomers } })
    }
    case 'change-team':
      return api.PATCH('/api/teams/{id}', { params: { path: { id: change.id } }, body: change.change })
    case 'archive-team':
      return api.PATCH('/api/teams/{id}', { params: { path: { id: change.id } }, body: { archived: true } })
    case 'enter-team':
      return api.PUT('/api/teams/{id}/members', {
        params: { path: { id: change.id } },
        body: { add: change.people, remove: [] },
      })
    case 'change-person':
      return api.PATCH('/api/people/{userId}', { params: { path: { userId: change.id } }, body: change.change })
  }
}
