import { expect, test } from 'vitest'
import { ALL_PERMISSIONS, can, canApprove, type Role } from '../src/index.ts'

test.each([
  ['employee', ['expense.create']],
  ['manager', ['expense.create', 'report.approve', 'mileage-rate.manage']],
  [
    'accountant',
    ['expense.create', 'report.review', 'export.create', 'payment.prepare', 'mileage-rate.manage', 'audit.read'],
  ],
  ['admin', ['expense.create', 'member.manage', 'settings.manage', 'mileage-rate.manage', 'audit.read']],
] as const)('%s has exactly its permissions', (role, expected) => {
  expect(ALL_PERMISSIONS.filter((p) => can([role], p)).sort()).toEqual([...expected].sort())
})

test('roles combine', () => expect(can(['employee', 'accountant'], 'export.create')).toBe(true))

test('combined roles grant nothing that none of them grants', () => {
  expect(ALL_PERMISSIONS.filter((p) => can(['employee', 'manager'], p)).sort()).toEqual([
    'expense.create',
    'mileage-rate.manage',
    'report.approve',
  ])
})

test('someone with no role has no permission', () => {
  expect(ALL_PERMISSIONS.filter((p) => can([], p))).toEqual([])
})

test.each(['owner', '', 'constructor', '__proto__', 'toString'])('the unknown role "%s" grants nothing', (name) => {
  expect(ALL_PERMISSIONS.filter((p) => can([name as Role], p))).toEqual([])
})

test('nobody approves their own expenses', () =>
  expect(canApprove({ roles: ['manager', 'admin'], actorId: 'a', ownerId: 'a' })).toBe(false))

test('a manager approves the expenses of someone else', () => {
  expect(canApprove({ roles: ['manager'], actorId: 'a', ownerId: 'b' })).toBe(true)
  expect(canApprove({ roles: ['employee', 'manager'], actorId: 'a', ownerId: 'b' })).toBe(true)
})

test.each<{ roles: readonly Role[] }>([
  { roles: ['employee'] },
  { roles: ['accountant'] },
  { roles: ['admin'] },
  { roles: ['employee', 'accountant', 'admin'] },
  { roles: [] },
])('roles $roles do not approve the expenses of someone else', ({ roles }) => {
  expect(canApprove({ roles, actorId: 'a', ownerId: 'b' })).toBe(false)
})
