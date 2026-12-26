import { can } from '@reimbear/core'
import { useEffect } from 'react'
import { useCompany } from '../../api/company.tsx'
import { useApi, usePolling } from '../../api/useApi.ts'
import { everyWaiting } from '../../pages/expenses/Approvals/reports.ts'

/** Others send reports while the page stays open. */
const EVERY = 5 * 60_000

const listeners = new Set<() => void>()

/** Says that something was decided, so that the number in the menu is asked for again. */
export function approvalsChanged(): void {
  for (const listener of listeners) listener()
}

/**
 * How many reports the person can approve now, for the number beside "Approvals" in the navigation. Null while that is
 * not known. The frame calls it for everyone: nothing is asked for those who approve nothing.
 */
export function useApprovalsWaiting(): number | null {
  const { current } = useCompany()
  const company = current !== null && can(current.roles, 'report.approve') ? current.id : null
  const { data, reload } = useApi(async () => (company === null ? { data: null } : everyWaiting()), [company])
  usePolling(reload, company === null ? null : EVERY)
  useEffect(() => {
    listeners.add(reload)
    return () => {
      listeners.delete(reload)
    }
  }, [reload])
  return data?.length ?? null
}
