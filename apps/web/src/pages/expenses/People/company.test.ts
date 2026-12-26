import type { Role } from '@reimbear/core'
import { expect, test } from 'vitest'
import { changesBetween } from './changes.ts'
import {
  addTeam,
  approverOf,
  archiveTeam,
  type Company,
  decisionsOf,
  enterTeam,
  giveManager,
  giveTeamManager,
  onlyApproverOf,
  type Person,
  receiveNewcomers,
  replaceManager,
  type Team,
} from './company.ts'

const person = (id: string, teamId: string | null, roles: Role[] = ['employee'], ownManagerId: string | null = null) =>
  ({ id, name: id, roles, teamId, ownManagerId, substitute: null }) satisfies Person
const team = (id: string, managerId: string | null, newcomers = false): Team => ({
  id,
  name: id,
  managerId,
  managerName: managerId,
  newcomers,
})

/** Mia approves for Sales and Elena for Office; each approves for the other. Nobody approves for Workshop yet. */
const ACME: Company = {
  people: [
    person('mia', 'sales', ['manager'], 'elena'),
    person('luc', 'sales'),
    person('nadia', 'sales'),
    person('elena', 'office', ['manager'], 'mia'),
    person('camille', 'office', ['employee'], 'mia'),
    person('henri', 'workshop'),
    person('sofia', null),
  ],
  teams: [team('sales', 'mia', true), team('office', 'elena'), team('workshop', null)],
}
const approverIn = (company: Company, id: string) => {
  const found = company.people.find((one) => one.id === id)
  return found && approverOf(found, company)?.id
}

test('a team without a manager and a person without a team need a decision, and nobody else does', () => {
  expect(decisionsOf(ACME).map(({ id }) => id)).toEqual(['workshop', 'sofia'])
})

test('a manager who may no longer approve leaves a decision to take, for the team and for a person', () => {
  const people = ACME.people.map((one) => (one.id === 'mia' ? { ...one, roles: ['employee'] as Role[] } : one))
  expect(decisionsOf({ ...ACME, people }).map(({ id }) => id)).toEqual(['sales', 'workshop', 'camille', 'sofia'])
  // Elena is the only one left who approves: no choice helps her, somebody has to become a manager first.
  expect(onlyApproverOf({ ...ACME, people })?.id).toBe('elena')
  expect(onlyApproverOf(ACME)).toBeUndefined()
})

test('without anyone who approves there is no choice to offer', () => {
  const people = ACME.people.map((one) => ({ ...one, roles: ['employee'] as Role[] }))
  expect(decisionsOf({ ...ACME, people })).toEqual([])
})

test('whoever enters a team gets its manager, and keeps the one chosen for them', () => {
  const after = giveTeamManager(enterTeam(ACME, ['luc', 'camille'], 'workshop'), 'workshop', 'elena')
  expect(approverIn(after, 'luc')).toBe('elena')
  expect(approverIn(after, 'camille')).toBe('mia')
  expect(changesBetween(ACME, after)).toEqual([
    { kind: 'change-team', id: 'workshop', change: { managerId: 'elena' } },
    { kind: 'enter-team', id: 'workshop', people: ['luc', 'camille'] },
  ])
})

test('whoever comes to manage their own team keeps the manager they had, which is saved with it', () => {
  const people = ACME.people.map((one) => ({ ...one, ownManagerId: null }))
  const followed = enterTeam({ ...ACME, people }, ['mia'], 'office')
  expect(approverIn(followed, 'mia')).toBe('elena')
  const led = giveTeamManager(followed, 'office', 'mia')
  expect(approverIn(led, 'mia')).toBe('elena')
  expect(changesBetween(followed, led)).toEqual([
    { kind: 'change-team', id: 'office', change: { managerId: 'mia' } },
    { kind: 'change-person', id: 'mia', change: { managerId: 'elena' } },
  ])
})

test('a team and a manager for one person are one request', () => {
  const after = giveManager(enterTeam(ACME, ['luc'], 'office'), ['luc'], 'mia')
  expect(changesBetween(ACME, after)).toEqual([
    { kind: 'change-person', id: 'luc', change: { teamId: 'office', managerId: 'mia' } },
  ])
})

test('whoever is given the manager of their team follows the team again', () => {
  expect(changesBetween(ACME, giveManager(ACME, ['camille'], 'elena'))).toEqual([
    { kind: 'change-person', id: 'camille', change: { managerId: null } },
  ])
})

test('a manager who is replaced gives up every team and person, except the new manager’s own expenses', () => {
  const after = replaceManager(ACME, 'mia', 'elena')
  expect(approverIn(after, 'luc')).toBe('elena')
  expect(approverIn(after, 'camille')).toBe('elena')
  expect(approverIn(after, 'elena')).toBe('mia')
  expect(changesBetween(ACME, after)).toEqual([
    { kind: 'change-team', id: 'sales', change: { managerId: 'elena' } },
    { kind: 'change-person', id: 'camille', change: { managerId: null } },
  ])
})

test('a new team that is sent again after a lost answer is not made twice', () => {
  const fairs = team('fairs', 'mia', true)
  const wanted = (company: Company) => receiveNewcomers(addTeam(company, fairs, ['luc']), 'fairs')
  expect(changesBetween(ACME, wanted(ACME))).toEqual([
    { kind: 'create-team', team: fairs },
    { kind: 'enter-team', id: 'fairs', people: ['luc'] },
  ])
  const made = { ...ACME, teams: [...ACME.teams.map((one) => ({ ...one, newcomers: false })), fairs] }
  expect(changesBetween(made, wanted(made))).toEqual([{ kind: 'enter-team', id: 'fairs', people: ['luc'] }])
})

test('the team that receives new people, and one that is archived, take one request each', () => {
  expect(changesBetween(ACME, receiveNewcomers(ACME, 'office'))).toEqual([
    { kind: 'change-team', id: 'office', change: { newcomers: true } },
  ])
  expect(changesBetween(ACME, archiveTeam(ACME, 'office'))).toEqual([{ kind: 'archive-team', id: 'office' }])
  expect(changesBetween(ACME, ACME)).toEqual([])
})

test('more people than one request takes are moved in several', () => {
  const crowd: Company = { ...ACME, people: Array.from({ length: 501 }, (_, index) => person(`p${index}`, 'sales')) }
  const after = enterTeam(
    crowd,
    crowd.people.map(({ id }) => id),
    'office',
  )
  expect(changesBetween(crowd, after).map((change) => change.kind === 'enter-team' && change.people.length)).toEqual([
    500, 1,
  ])
})
