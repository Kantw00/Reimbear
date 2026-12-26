import { useState } from 'react'
import { codeOf } from '../../../api/errors.ts'
import { type Home, type ListedReport, paidReports } from './load.ts'

type Pages = { of: Home; reports: readonly ListedReport[]; next: string | null; code: string | null }

/** The reports that were reimbursed, from the last one, as far back as the person asked since the page was loaded. */
export function useOlder(home: Home) {
  const [held, setHeld] = useState<Pages | null>(null)
  const { reports, next, code } = held?.of === home ? held : { ...home.paid, code: null }

  async function ask() {
    if (next === null) return
    const { data, error } = await paidReports(next)
    if (data) setHeld({ of: home, reports: [...reports, ...data.reports], next: data.next, code: null })
    else setHeld({ of: home, reports, next, code: codeOf(error) })
  }
  return { reports, hasMore: next !== null, code, ask }
}
