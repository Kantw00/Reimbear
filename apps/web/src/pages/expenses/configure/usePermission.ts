import { can, type Permission } from '@reimbear/core'
import { useCompany } from '../../../api/company.tsx'

/** Whether the person may do something in the company of this tab. The server decides again. */
export function usePermission(permission: Permission): boolean {
  const { current } = useCompany()
  return can(current?.roles ?? [], permission)
}
