import { describe, expect, test } from 'vitest'
import { approversOf, type Colleague } from '../src/index.ts'

type Question = Parameters<typeof approversOf>[0]

const person = (userId: string, more: Partial<Colleague> = {}): Colleague => ({
  userId,
  active: true,
  roles: ['employee'],
  managerId: null,
  substitute: null,
  ...more,
})
const manager = (userId: string, more: Partial<Colleague> = {}) => person(userId, { roles: ['manager'], ...more })

/** Asks who can approve the first level of a report of Olga, unless told otherwise. */
const ask = (colleagues: Colleague[], more: Partial<Question> = {}) =>
  approversOf({
    ownerId: 'olga',
    level: 1,
    today: '2026-07-15',
    secondApproverId: null,
    otherLevelApproverId: null,
    colleagues,
    ...more,
  })

const themself = (userId: string) => ({ userId, actingFor: null })
const JULY = { from: '2026-07-06', until: '2026-07-17' }
const olga = person('olga', { managerId: 'marc' })

describe('the person who decides', () => {
  test('is the manager of the owner at level 1', () => {
    const answer = ask([olga, manager('marc'), manager('nina')], { secondApproverId: 'nina' })
    expect(answer).toEqual({ approvers: [themself('marc')], fallback: false })
  })

  test('is the second approver of the company at level 2', () => {
    const answer = ask([olga, manager('marc'), manager('nina')], { level: 2, secondApproverId: 'nina' })
    expect(answer).toEqual({ approvers: [themself('nina')], fallback: false })
  })

  test('stays the manager when the owner has left', () => {
    const gone = person('olga', { active: false, managerId: 'marc' })
    expect(ask([gone, manager('marc'), manager('nina')])).toEqual({ approvers: [themself('marc')], fallback: false })
  })
})

describe('a substitute', () => {
  const marc = manager('marc', { substitute: { userId: 'sara', ...JULY } })

  test.each([
    { today: '2026-07-05', acts: false },
    { today: '2026-07-06', acts: true },
    { today: '2026-07-17', acts: true },
    { today: '2026-07-18', acts: false },
  ])('approves during the absence, first and last day included, not the day after: $today', ({ today, acts }) => {
    expect(ask([olga, marc, manager('sara')], { today })).toEqual({
      approvers: acts ? [themself('marc'), { userId: 'sara', actingFor: 'marc' }] : [themself('marc')],
      fallback: false,
    })
  })

  test('replaces the second approver too', () => {
    const answer = ask([olga, marc, manager('sara')], { level: 2, secondApproverId: 'marc' })
    expect(answer.approvers).toEqual([themself('marc'), { userId: 'sara', actingFor: 'marc' }])
  })

  test.each([
    ['is no longer active', manager('sara', { active: false })],
    ['has lost the role', person('sara')],
  ])('who %s does not approve', (_, sara) => {
    expect(ask([olga, marc, sara])).toEqual({ approvers: [themself('marc')], fallback: false })
  })

  test('has no substitute of their own', () => {
    const sara = manager('sara', { substitute: { userId: 'tom', ...JULY } })
    expect(ask([olga, marc, sara, manager('tom')]).approvers.map(({ userId }) => userId)).toEqual(['marc', 'sara'])
  })

  test('who is the absent person themself is listed once', () => {
    const alone = manager('marc', { substitute: { userId: 'marc', ...JULY } })
    expect(ask([olga, alone])).toEqual({ approvers: [themself('marc')], fallback: false })
  })

  test('acts for nobody once the person has left: everyone who can approve is asked', () => {
    const left = manager('marc', { active: false, substitute: { userId: 'sara', ...JULY } })
    expect(ask([olga, left, manager('sara'), manager('nina')])).toEqual({
      approvers: [themself('sara'), themself('nina')],
      fallback: true,
    })
  })
})

describe('nobody approves their own report', () => {
  const owner = manager('olga', { managerId: 'marc' })

  test('as their own manager', () => {
    const answer = ask([manager('olga', { managerId: 'olga' }), manager('nina')])
    expect(answer).toEqual({ approvers: [themself('nina')], fallback: true })
  })

  test('as the substitute of their manager', () => {
    const marc = manager('marc', { substitute: { userId: 'olga', ...JULY } })
    expect(ask([owner, marc])).toEqual({ approvers: [themself('marc')], fallback: false })
  })

  test('as the second approver', () => {
    const answer = ask([owner, manager('nina')], { level: 2, secondApproverId: 'olga' })
    expect(answer).toEqual({ approvers: [themself('nina')], fallback: true })
  })

  test('through a substitute that they chose', () => {
    const away = manager('olga', { substitute: { userId: 'sara', ...JULY } })
    const answer = ask([away, manager('sara'), manager('nina')], { level: 2, secondApproverId: 'olga' })
    expect(answer).toEqual({ approvers: [themself('sara'), themself('nina')], fallback: true })
  })

  test('as the only person who can approve', () => {
    const everyRole = person('olga', { roles: ['employee', 'manager', 'accountant', 'admin'] })
    expect(ask([everyRole, person('paul')])).toEqual({ approvers: [], fallback: true })
  })
})

describe('one person does not give both approvals', () => {
  const second = { level: 2, otherLevelApproverId: 'marc' } as const

  test('as manager and second approver', () => {
    const answer = ask([olga, manager('marc'), manager('nina')], { ...second, secondApproverId: 'marc' })
    expect(answer).toEqual({ approvers: [themself('nina')], fallback: true })
  })

  test('as manager and substitute of the second approver', () => {
    const nina = manager('nina', { substitute: { userId: 'marc', ...JULY } })
    const answer = ask([olga, manager('marc'), nina], { ...second, secondApproverId: 'nina' })
    expect(answer).toEqual({ approvers: [themself('nina')], fallback: false })
  })

  test('as the only person who can approve', () => {
    expect(ask([olga, manager('marc')], second)).toEqual({ approvers: [], fallback: true })
  })
})

describe('everyone who can approve is asked', () => {
  const others = [manager('nina'), person('paul'), manager('rosa', { active: false }), manager('tom')]
  const everyone = { approvers: [themself('nina'), themself('tom')], fallback: true }

  test.each([
    ['the owner has no manager', [person('olga')]],
    ['the manager is not in the company', [olga]],
    ['the manager is no longer active', [olga, manager('marc', { active: false })]],
    ['the manager has lost the role', [olga, person('marc')]],
  ])('when %s', (_, people) => {
    expect(ask([...people, ...others])).toEqual(everyone)
  })

  test('when the company has not chosen a second approver', () => {
    expect(ask([olga, ...others], { level: 2 })).toEqual(everyone)
  })
})

test('nobody is left when no one has the role', () => {
  expect(ask([olga, person('marc'), person('paul', { roles: ['accountant', 'admin'] })])).toEqual({
    approvers: [],
    fallback: true,
  })
})
