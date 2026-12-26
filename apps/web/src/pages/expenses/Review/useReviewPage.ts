import { useState } from 'react'
import { api } from '../../../api/client.ts'
import { useApi } from '../../../api/useApi.ts'
import type { Page, ShownState } from './reviewData.ts'

const PAGE = 50

/** Where a page starts: after a line of the one before it, whose last report may go on. */
type Start = { before: string | null; lastReport: string | null }
const FIRST: Start = { before: null, lastReport: null }

/** The lines of a state, a page at a time. The server gives only the way to the next page, so the way back is kept. */
export function useReviewPage(state: ShownState, days: { from: string; to: string } | null) {
  const [starts, setStarts] = useState<readonly Start[]>([FIRST])
  const start = starts.at(-1) ?? FIRST
  const from = days?.from
  const to = days?.to

  const { data, code, loading, reload } = useApi(async () => {
    const query = { state, ...(from !== undefined && { from }), ...(to !== undefined && { to }) }
    const ask = (before: string | null, limit: number) =>
      api.GET('/api/review', { params: { query: { ...query, limit, ...(before !== null && { before }) } } })
    const { data, error } = await ask(start.before, PAGE)
    if (!data) return { error }
    // Whether the last report goes on there: nobody should end the review of lines that they have not seen.
    const rest = data.next === null ? null : await ask(data.next, 1)
    return {
      data: {
        ...data,
        following: rest?.data?.expenses[0]?.report.id ?? null,
        isRestUnknown: rest !== null && rest.data === undefined,
      },
    }
  }, [state, from, to, start])

  // The last lines of a page were reviewed: what is left is on the pages before.
  if (data !== null && data.expenses.length === 0 && starts.length > 1) setStarts([FIRST])

  const next = data?.next ?? null
  return {
    page: data satisfies Page | null,
    code,
    loading,
    reload,
    number: starts.length,
    count: Math.max(Math.ceil((data?.totals.expenses ?? 0) / PAGE), starts.length),
    /** The report that started on the page before, and the one that goes on on the next one. */
    startedBefore: start.lastReport,
    goesOn: data?.following ?? null,
    /** The last report of the page, when the next page could not be asked whether it goes on there. */
    restUnknown: data?.isRestUnknown ? (data.expenses.at(-1)?.report.id ?? null) : null,
    forward:
      next === null
        ? null
        : () => setStarts((now) => [...now, { before: next, lastReport: data?.expenses.at(-1)?.report.id ?? null }]),
    back: starts.length === 1 ? null : () => setStarts((now) => now.slice(0, -1)),
  }
}
