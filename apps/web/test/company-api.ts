import type { Role } from '@reimbear/core'
import { json, mockApi } from './api-mock.ts'

export type FakePerson = {
  name: string
  roles: Role[]
  team?: string
  /** The manager chosen for this person alone. */
  manager?: string
  substitute?: { userId: string; from: string; until: string }
}
export type FakeTeam = { name: string; manager?: string; newcomers?: boolean }
export type FakeCompany = { people: Record<string, FakePerson>; teams: Record<string, FakeTeam> }

const COMPANY = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0a01'

/**
 * What the server says to someone who is signed in and works at Acme. The first person is that one, unless it is said.
 */
export function signedIn(roles: Role[], session: { ssoCompanyId?: string } = {}) {
  const { ssoCompanyId = null } = session
  const user = { id: 'anna', name: 'Anna Rossi', email: 'anna.rossi@acme.example', locale: 'en' }
  const method = ssoCompanyId === null ? 'password+totp' : 'saml'
  return {
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () => json({ user, method, next: null, ssoCompanyId }),
    'GET /api/companies': () => json({ companies: [{ id: COMPANY, name: 'Acme', roles, ssoRequired: false }] }),
    'GET /api/companies/current': () => json({}),
  }
}

/** A membership has an id of its own, which is not that of the person. */
export const membershipOf = (userId: string) => `membership-${userId}`

type PersonChange = { managerId?: string | null; teamId?: string | null }
type TeamChange = { name?: string; managerId?: string | null; newcomers?: boolean; archived?: boolean }
type Answers = Parameters<typeof mockApi>[0]

/**
 * Answers for the teams of a company, and changes them as the server does. The ids are the names of the properties of
 * `company`, which holds what the server knows at each moment. `others` answers the rest, or in place of the usual.
 */
export function mockCompany(company: FakeCompany, others: Answers = {}) {
  const { people, teams } = company
  const approves = (id: string | undefined) => id !== undefined && (people[id]?.roles.includes('manager') ?? false)

  const personOf = (userId: string) => {
    const person = people[userId]
    if (!person) throw new Error(`Nobody has the id ${userId}`)
    const { name, roles, team, manager, substitute = null } = person
    const ofTeam = team === undefined ? undefined : teams[team]?.manager
    const managerId = manager ?? (ofTeam === userId ? undefined : ofTeam)
    const from = manager === undefined ? 'team' : 'person'
    const managerFrom = managerId === undefined ? null : from
    const managerValid = approves(managerId)
    return {
      userId,
      name,
      roles,
      teamId: team ?? null,
      managerId: managerId ?? null,
      managerFrom,
      managerValid,
      substitute,
    }
  }
  const teamOf = (id: string) => {
    const team = teams[id]
    if (!team) throw new Error(`No team has the id ${id}`)
    const { name, manager, newcomers = false } = team
    const members = Object.values(people).filter((person) => person.team === id).length
    const named = manager === undefined ? null : { userId: manager, name: people[manager]?.name ?? 'Someone who left' }
    return { id, name, manager: named, managerValid: approves(manager), members, newcomers }
  }
  const isRefused = (id: string | null | undefined) => typeof id === 'string' && !approves(id)
  const receiveOnly = (id: string) => {
    for (const [other, team] of Object.entries(teams)) team.newcomers = other === id
  }

  function changeTeam(id: string, { name, managerId, newcomers, archived }: TeamChange) {
    const team = teams[id]
    if (!team) return json({ code: 'NOT_FOUND' }, 404)
    if (isRefused(managerId)) return json({ code: 'MANAGER_NOT_ALLOWED' }, 422)
    const isTaken = Object.entries(teams).some(
      ([other, one]) => other !== id && one.name.toLowerCase() === name?.toLowerCase(),
    )
    if (isTaken) return json({ code: 'NAME_TAKEN' }, 409)
    const answer = teamOf(id)
    if (archived) {
      if (answer.members > 0) return json({ code: 'TEAM_NOT_EMPTY' }, 409)
      delete teams[id]
      return json({ ...answer, newcomers: false })
    }
    if (name !== undefined) team.name = name
    if (typeof managerId === 'string') team.manager = managerId
    if (managerId === null) delete team.manager
    if (newcomers) receiveOnly(id)
    return json(teamOf(id))
  }

  function changePerson(id: string, { managerId, teamId }: PersonChange) {
    const person = people[id]
    if (!person) return json({ code: 'NOT_FOUND' }, 404)
    if (managerId === id || isRefused(managerId)) return json({ code: 'MANAGER_NOT_ALLOWED' }, 422)
    if (typeof managerId === 'string') person.manager = managerId
    if (managerId === null) delete person.manager
    if (typeof teamId === 'string') person.team = teamId
    if (teamId === null) delete person.team
    return json(personOf(id))
  }

  const byId =
    (change: (id: string, body: unknown) => Response) =>
    ({ url }: Request, body: unknown) =>
      change(new URL(url).pathname.split('/')[3] ?? '', body)
  const patchPerson = byId((id, body) => changePerson(id, body as PersonChange))
  const patchTeam = byId((id, body) => changeTeam(id, body as TeamChange))
  const patchMember = byId((id, body) => {
    const person = Object.entries(people).find(([userId]) => membershipOf(userId) === id)?.[1]
    if (!person) return json({ code: 'NOT_FOUND' }, 404)
    person.roles = (body as { roles: Role[] }).roles
    return json({})
  })
  const putMembers = byId((id, body) => {
    for (const userId of (body as { add: string[] }).add) changePerson(userId, { teamId: id })
    return json(teamOf(id))
  })

  const answers: Answers = {
    ...signedIn(['admin']),
    'GET /api/people': () => json({ people: Object.keys(people).map(personOf) }),
    'GET /api/members': () =>
      json({
        members: Object.entries(people).map(([userId, { name, roles }]) => ({
          ...{ id: membershipOf(userId), userId, name, roles, email: `${userId}@acme.example`, origin: 'invitation' },
          ...{ emergencyAccess: false, hasSecondFactor: true, hasPassword: true, joinedAt: '2026-01-05T08:00:00.000Z' },
        })),
      }),
    'GET /api/teams': () => json({ teams: Object.keys(teams).map(teamOf) }),
    'GET /api/accounting-settings': () =>
      json({ country: 'CH', currency: 'CHF', secondApprovalAbove: null, secondApproverId: null }),
    'POST /api/teams': (body) => {
      const { id, name, managerId, newcomers } = body as { id: string; name: string } & TeamChange
      const isNew = teams[id] === undefined
      teams[id] ??= { name }
      changeTeam(id, { managerId: managerId ?? null, newcomers: newcomers ?? false })
      return json(teamOf(id), isNew ? 201 : 200)
    },
    ...others,
  }
  // The path of a change holds an id, so the answers are found by what comes before it.
  for (const id of Object.keys(people)) {
    answers[`PATCH /api/people/${id}`] ??= (body, request) => patchPerson(request, body)
    for (const member of [id, membershipOf(id)]) {
      answers[`PATCH /api/members/${member}`] ??= (body, request) => patchMember(request, body)
    }
  }
  const forTeam = (id: string) => {
    answers[`PATCH /api/teams/${id}`] ??= (body, request) => patchTeam(request, body)
    answers[`PUT /api/teams/${id}/members`] ??= (body, request) => putMembers(request, body)
  }
  for (const id of Object.keys(teams)) forTeam(id)
  const create = answers['POST /api/teams']
  answers['POST /api/teams'] = (body, request) => {
    forTeam((body as { id: string }).id)
    return create?.(body, request) ?? json({ code: 'UNKNOWN' }, 500)
  }
  return mockApi(answers)
}

/** The changes that were asked for, without what the page only reads. */
export const changesIn = ({ calls }: ReturnType<typeof mockApi>) =>
  calls.filter(({ key }) => !key.startsWith('GET ')).map(({ key, body }) => [key, body])
