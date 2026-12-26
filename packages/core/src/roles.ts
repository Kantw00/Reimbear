export type Role = 'employee' | 'manager' | 'accountant' | 'admin'

/** Every permission. `Permission` is derived from this list, so the two cannot differ. */
export const ALL_PERMISSIONS = [
  'expense.create',
  'report.approve',
  'report.review',
  'export.create',
  'payment.prepare',
  'member.manage',
  'settings.manage',
  'mileage-rate.manage',
  'audit.read',
] as const

export type Permission = (typeof ALL_PERMISSIONS)[number]

const ROLE_PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  employee: ['expense.create'],
  manager: ['expense.create', 'report.approve', 'mileage-rate.manage'],
  accountant: [
    'expense.create',
    'report.review',
    'export.create',
    'payment.prepare',
    'mileage-rate.manage',
    'audit.read',
  ],
  admin: ['expense.create', 'member.manage', 'settings.manage', 'mileage-rate.manage', 'audit.read'],
}

/**
 * The permissions that one role grants. Roles come from stored data, so a value that is not a role can arrive here
 * despite its type: it grants nothing, including when it is the name of a property that every object has.
 */
function permissionsOf(role: Role): readonly Permission[] {
  return Object.hasOwn(ROLE_PERMISSIONS, role) ? ROLE_PERMISSIONS[role] : []
}

/** Tells whether at least one of the roles grants the permission. A person can hold several roles. */
export function can(roles: readonly Role[], permission: Permission): boolean {
  return roles.some((role) => permissionsOf(role).includes(permission))
}

/**
 * Tells whether the actor may approve the expenses of the owner. Nobody approves their own expenses, whatever their
 * roles. The two identifiers are compared exactly, so both must be written the same way.
 */
export function canApprove(input: { roles: readonly Role[]; actorId: string; ownerId: string }): boolean {
  return input.actorId !== input.ownerId && can(input.roles, 'report.approve')
}
