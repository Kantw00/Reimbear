import type { Role } from '@reimbear/core'
import { useTranslation } from '../../i18n/index.ts'

/** The roles, from the one that everyone has to the one that may do the most. */
export const ROLES = ['employee', 'manager', 'accountant', 'admin'] as const satisfies Role[]

/** Gives the function that names roles, always in the same order: "Manager, Administrator". */
export function useRoleNames(): (roles: readonly string[]) => string {
  const { t } = useTranslation()
  return (roles) =>
    ROLES.filter((role) => roles.includes(role))
      .map((role) => t(`admin.roles.${role}`))
      .join(', ')
}
