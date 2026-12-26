import { can } from '@reimbear/core'
import { useEffect } from 'react'
import { api } from '../../api/client.ts'
import { useCompany } from '../../api/company.tsx'
import { useApi } from '../../api/useApi.ts'

const listeners = new Set<() => void>()

/** Tells the menu that a review was completed, or that something went back. */
export function tellReviewChanged(): void {
  for (const listener of listeners) listener()
}

/** Asks again each time that something was reviewed, reversed or sent back. */
export function useReviewChanged(ask: () => unknown): void {
  useEffect(() => {
    const listener = () => void ask()
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }, [ask])
}

/**
 * How many approved expenses accounting has not reviewed yet, for the number beside "Review" in the navigation. Null
 * while that is not known. The frame calls it for everyone: for those who review nothing, it asks nothing.
 */
export function useReviewWaiting(): number | null {
  const { current } = useCompany()
  const companyId = current !== null && can(current.roles, 'report.review') ? current.id : null
  const { data, reload } = useApi(async () => {
    if (companyId === null) return { data: null }
    // The totals are those of all that wait, whatever the page holds.
    return api.GET('/api/review', { params: { query: { state: 'approved', limit: 1 } } })
  }, [companyId])

  useReviewChanged(reload)
  return data?.totals.expenses ?? null
}
