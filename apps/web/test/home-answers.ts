import type { paths } from '@reimbear/api-types'
import { json } from './api-mock.ts'

type Answer<Path extends keyof paths> = paths[Path] extends {
  get: { responses: { 200: { content: { 'application/json': infer Body } } } }
}
  ? Body
  : never

export type SampleExpense = Answer<'/api/expenses'>['expenses'][number]
export type SampleReport = Answer<'/api/reports/{id}'>
export type SampleReceipt = Answer<'/api/receipts/{id}'>

export type SampleCategory = Answer<'/api/categories'>['categories'][number]

type Home = {
  /** The expenses in no report. */
  loose?: SampleExpense[]
  reports?: SampleReport[]
  receipts?: SampleReceipt[]
  categories?: SampleCategory[]
  owed?: number
  account?: Answer<'/api/bank-account'>
  reading?: Partial<Answer<'/api/reading'>>
}

/** What the list says of a draft that someone else sent back. */
function returnedBy(steps: SampleReport['steps']) {
  const last = steps.at(-1)
  const isReturn = last?.to === 'draft' && ['refuse', 'ask-correction', 'return'].includes(last.action)
  return isReturn ? { action: last.action, reason: last.reason } : null
}

/** How many reports a page of the list has in these answers, so that a test can reach its end. */
const PAGE = 10

/**
 * What the first page after sign-in asks for, as answers for `mockApi`. Without anything, it is that of a person who has
 * just arrived. The answers read `home` at each request: a test changes it as the server would.
 */
export function homeAnswers(home: Home = {}) {
  const expenses = () => [...(home.loose ?? []), ...(home.reports ?? []).flatMap((report) => report.expenses)]
  const one = <Item extends { id: string }>(items: () => Item[] | undefined) => {
    return (_body: unknown, request: Request) => {
      const id = new URL(request.url).pathname.split('/').at(-1)
      const found = items()?.find((item) => item.id === id)
      return found ? json(found) : json({ code: 'NOT_FOUND' }, 404)
    }
  }
  return {
    'GET /api/expenses': (_body: unknown, request: Request) => {
      const query = new URL(request.url).searchParams
      const isOpen = ({ reportId }: SampleExpense) =>
        reportId === null || home.reports?.find(({ id }) => id === reportId)?.state === 'draft'
      const asked = query.get('report') === 'open' ? expenses().filter(isOpen) : expenses()
      const receipts = (home.receipts ?? []).filter(({ id }) => asked.some(({ receiptId }) => receiptId === id))
      return json({ expenses: asked, next: null, ...(query.get('receipts') === 'true' && { receipts }) })
    },
    'GET /api/reports': (_body: unknown, request: Request) => {
      const query = new URL(request.url).searchParams
      const all = (home.reports ?? []).filter(({ state }) => state === query.get('state'))
      const start = Number(query.get('before') ?? 0)
      return json({
        reports: all.slice(start, start + PAGE).map(({ expenses, steps, ...report }) => ({
          ...report,
          count: expenses.length,
          returned: returnedBy(steps),
        })),
        next: all.length > start + PAGE ? String(start + PAGE) : null,
        owed: { amount: home.owed ?? 0, currency: 'CHF' },
      })
    },
    'GET /api/categories': () => json({ categories: home.categories ?? [] }),
    'GET /api/bank-account': () => json(home.account ?? { confirmed: null, pending: null, refused: null, held: null }),
    'GET /api/reading': () => json({ on: true, provider: 'anthropic', ...home.reading }),
    ...Object.fromEntries((home.reports ?? []).map(({ id }) => [`GET /api/reports/${id}`, one(() => home.reports)])),
    ...Object.fromEntries((home.receipts ?? []).map(({ id }) => [`GET /api/receipts/${id}`, one(() => home.receipts)])),
  }
}
