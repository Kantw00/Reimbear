import type { paths } from '@reimbear/api-types'
import { can, type Role } from '@reimbear/core'

type AnswerOf<Path extends '/api/people' | '/api/teams'> =
  paths[Path]['get']['responses'][200]['content']['application/json']

export type Person = {
  id: string
  name: string
  roles: readonly Role[]
  teamId: string | null
  /** The manager chosen for this person alone. Without one, the manager of the team counts. */
  ownManagerId: string | null
  substitute: { userId: string; from: string; until: string } | null
}

export type Team = {
  id: string
  name: string
  /** It can be someone who may no longer approve, or who left. */
  managerId: string | null
  managerName: string | null
  /** Whether people who join without a team named enter it. One team at most does. */
  newcomers: boolean
}

/** Who approves for whom: the people of a company and its teams. A change makes another one, and is not saved yet. */
export type Company = { people: Person[]; teams: Team[] }

export function companyOf({ people }: AnswerOf<'/api/people'>, { teams }: AnswerOf<'/api/teams'>): Company {
  return {
    people: people.map(({ userId, name, roles, teamId, managerId, managerFrom, substitute }) => ({
      id: userId,
      name,
      roles,
      teamId,
      ownManagerId: managerFrom === 'person' ? managerId : null,
      substitute,
    })),
    teams: teams.map(({ id, name, manager, newcomers }) => ({
      id,
      name,
      managerId: manager?.userId ?? null,
      managerName: manager?.name ?? null,
      newcomers,
    })),
  }
}

export const teamOf = ({ teamId }: Person, { teams }: Company) => teams.find(({ id }) => id === teamId)

export const membersOf = (teamId: string, { people }: Company) => people.filter((one) => one.teamId === teamId)

/** Those who can approve. */
export const approversOf = ({ people }: Company) => people.filter(({ roles }) => can(roles, 'report.approve'))

const approver = (id: string | null | undefined, company: Company) => approversOf(company).find((one) => one.id === id)

/** Who approves for a team, unless that person may no longer approve. */
export const managerOf = (team: Team | undefined, company: Company) => approver(team?.managerId, company)

/** The manager who counts for a person: their own, else the one of their team. Nobody approves their own expenses. */
export function approverOf(person: Person, company: Company): Person | undefined {
  const found = approver(person.ownManagerId ?? teamOf(person, company)?.managerId, company)
  return found?.id === person.id ? undefined : found
}

/** The manager chosen for a person, when it is not the one of the team. */
export function ownApproverOf(person: Person, company: Company): Person | undefined {
  if (person.ownManagerId === null || person.ownManagerId === teamOf(person, company)?.managerId) return undefined
  return approver(person.ownManagerId, company)
}

/** Whoever would now approve their own expenses keeps the manager they had. */
function keepManagers(before: Company, after: Company): Company {
  const people = after.people.map((person) => {
    if (person.ownManagerId !== null || teamOf(person, after)?.managerId !== person.id) return person
    const old = before.people.find(({ id }) => id === person.id)
    return { ...person, ownManagerId: (old && approverOf(old, before)?.id) ?? null }
  })
  return { ...after, people }
}

const changePeople = (company: Company, ids: readonly string[], change: (person: Person) => Partial<Person>) => ({
  ...company,
  people: company.people.map((one) => (ids.includes(one.id) ? { ...one, ...change(one) } : one)),
})

export const enterTeam = (company: Company, ids: readonly string[], teamId: string | null): Company =>
  keepManagers(
    company,
    changePeople(company, ids, () => ({ teamId })),
  )

/**
 * Gives people a manager of their own, or, with `null`, the one of their team again. Whoever is given the manager that
 * their team has too simply follows the team.
 */
export const giveManager = (company: Company, ids: readonly string[], managerId: string | null): Company =>
  keepManagers(
    company,
    changePeople(company, ids, (person) => ({
      ownManagerId: teamOf(person, company)?.managerId === managerId ? null : managerId,
    })),
  )

const changeTeam = (company: Company, teamId: string, change: Partial<Team>): Company => ({
  ...company,
  teams: company.teams.map((team) => (team.id === teamId ? { ...team, ...change } : team)),
})

export const renameTeam = (company: Company, teamId: string, name: string) => changeTeam(company, teamId, { name })

export const giveTeamManager = (company: Company, teamId: string, managerId: string): Company =>
  keepManagers(
    company,
    changeTeam(company, teamId, { managerId, managerName: approver(managerId, company)?.name ?? null }),
  )

export const receiveNewcomers = (company: Company, teamId: string): Company => ({
  ...company,
  teams: company.teams.map((team) => ({ ...team, newcomers: team.id === teamId })),
})

export const archiveTeam = (company: Company, teamId: string): Company => ({
  ...company,
  teams: company.teams.filter(({ id }) => id !== teamId),
})

/** Makes a team with these people. One that an earlier attempt already made is changed instead. */
export function addTeam(company: Company, team: Team, ids: readonly string[]): Company {
  const others = company.teams.filter(({ id }) => id !== team.id)
  return enterTeam({ ...company, teams: [...others, team] }, ids, team.id)
}

/** What a manager approves for: teams, and the people for whom this manager was chosen one by one. */
export const chargesOf = (managerId: string, { teams, people }: Company) => ({
  teams: teams.filter((team) => team.managerId === managerId),
  people: people.filter((person) => person.ownManagerId === managerId),
})

/** Gives someone all that another manager approves for. Their own expenses, if any, stay with that manager. */
export function replaceManager(company: Company, fromId: string, toId: string): Company {
  const { teams, people } = chargesOf(fromId, company)
  const led = teams.reduce((all, team) => giveTeamManager(all, team.id, toId), company)
  const ids = people.map(({ id }) => id).filter((id) => id !== toId)
  return giveManager(led, ids, toId)
}

/** Someone, or a whole team, whom nobody in particular approves for. */
export type Decision = { kind: 'team'; id: string; team: Team } | { kind: 'person'; id: string; person: Person }

/** Whether what a person sends can be approved by nobody at all. */
const isStuck = (person: Person, company: Company) => approversOf(company).every(({ id }) => id === person.id)

/** The only person who approves: their own expenses can go nowhere. */
export function onlyApproverOf(company: Company): Person | undefined {
  const [first, ...others] = approversOf(company)
  return others.length === 0 && company.people.length > 1 ? first : undefined
}

/**
 * What waits for a decision: the teams first, because one choice helps several people. Those who are stuck are not among
 * them, since no choice helps before someone else can approve.
 */
export function decisionsOf(company: Company): Decision[] {
  if (approversOf(company).length === 0) return []
  const open = company.teams.filter((team) => managerOf(team, company) === undefined)
  const teams = open.map((team): Decision => ({ kind: 'team', id: team.id, team }))
  const people = company.people
    .filter((person) => approverOf(person, company) === undefined && !isStuck(person, company))
    // The choice for the team is theirs too.
    .filter((person) => person.ownManagerId !== null || !open.some(({ id }) => id === person.teamId))
    .map((person): Decision => ({ kind: 'person', id: person.id, person }))
  return [...teams, ...people]
}

/** A person in no team chooses a team first, where one has a manager who can approve for them. */
export function teamsToEnter(person: Person, company: Company): Team[] {
  if (person.teamId !== null || person.ownManagerId !== null) return []
  return company.teams.filter((team) => team.managerId !== person.id && managerOf(team, company) !== undefined)
}

/** Whether a team already has this name, as the server compares them. */
export function isNameTaken(name: string, { teams }: Company, ownId: string): boolean {
  const wanted = name.trim().toLowerCase()
  return teams.some((team) => team.id !== ownId && team.name.toLowerCase() === wanted)
}
