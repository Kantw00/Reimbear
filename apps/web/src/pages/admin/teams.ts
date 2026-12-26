import { api } from '../../api/client.ts'
import { codeOf } from '../../api/errors.ts'
import type { Reply } from './useAnswer.ts'

export type Team = {
  id: string
  name: string
  /** Who approves for the team. */
  manager: { userId: string; name: string } | null
  /** Whether that person can approve at the moment. */
  managerValid: boolean
  members: number
  /** People who join without a team named enter this one. */
  newcomers: boolean
}

export type Teams = {
  teams: Team[]
  /** The team of each person, by the id of the person. */
  teamOf: Map<string, string>
}

// The routes of the teams are not in the types of the API yet.
const get = api.GET as unknown as (path: string) => Promise<Reply<unknown>>

const NO_TEAMS: Reply<Teams> = { data: { teams: [], teamOf: new Map() } }

/** The teams of the company. A server that does not know teams answers as a company that has none. */
export async function loadTeams(): Promise<Reply<Teams>> {
  const { data, error } = await get('/api/teams')
  if (error !== undefined) return codeOf(error) === 'NOT_FOUND' ? NO_TEAMS : { error }
  const { teams } = data as { teams: Team[] }
  if (teams.length === 0) return NO_TEAMS
  const answer = await get('/api/people')
  if (answer.error !== undefined) return { error: answer.error }
  const { people } = answer.data as { people: { userId: string; teamId?: string | null }[] }
  const teamOf = new Map(people.flatMap(({ userId, teamId }) => (teamId ? [[userId, teamId]] : [])))
  return { data: { teams, teamOf } }
}
