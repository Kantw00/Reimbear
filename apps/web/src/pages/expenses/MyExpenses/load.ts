import type { paths } from '@reimbear/api-types'
import type { ReportState, TaxMode } from '@reimbear/core'
import { api } from '../../../api/client.ts'
import { codeOf } from '../../../api/errors.ts'
import { EVERY_FACT, factsOfPolicy, type PolicyFacts } from '../NewExpense/policyUse.ts'

type Answered<Path extends keyof paths> = paths[Path] extends {
  get: { responses: { 200: { content: { 'application/json': infer Body } } } }
}
  ? Body
  : never

export type Expense = Answered<'/api/expenses'>['expenses'][number]
export type ListedReport = Answered<'/api/reports'>['reports'][number]
/** A report that the person has now, with its expenses. */
export type Draft = ListedReport & { expenses: Expense[] }
export type Category = Answered<'/api/categories'>['categories'][number]
/** What the list of expenses says of a receipt. */
export type Receipt = NonNullable<Answered<'/api/expenses'>['receipts']>[number]

/** What the page shows, as the server gave it. */
export type Home = {
  /** The expenses in no report. */
  loose: Expense[]
  /** The reports that the person has now, never sent or back with them. */
  drafts: Draft[]
  /** What somebody else has now. */
  underWay: ListedReport[]
  /** The last ones that were reimbursed, and where the older ones begin. */
  paid: { reports: ListedReport[]; next: string | null }
  owed: { amount: number; currency: string }
  /** The last expenses, for what the list of reports does not say of them. */
  recent: Expense[]
  /** The receipts of which the reading still matters, by their id. */
  receipts: ReadonlyMap<string, Receipt>
  categories: ReadonlyMap<string, Category>
  /** The country of the company, which says what becomes of the taxes of a receipt that was read. */
  country: string | null
  /** How it writes down the taxes at home. */
  taxMode?: TaxMode | undefined
  account: Answered<'/api/bank-account'> | null
  /** Whether receipts are read at all. */
  isReading: boolean
  /** Whether the company has to give a key and has not. Whoever can do nothing about it may not know. */
  isKeyMissing: boolean
  /** Whether the company has an expense policy to read. */
  hasPolicy: boolean
  /** The facts that a receipt fills in for it. */
  policyFacts: PolicyFacts
}

type Answer<Data> = { data?: Data | undefined; error?: unknown }

class Refused extends Error {
  readonly code: string
  constructor(code: string) {
    super(`The API refused with ${code}`)
    this.code = code
  }
}

function given<Data>({ data, error }: Answer<Data>): Data {
  if (error !== undefined || data === undefined) throw new Refused(codeOf(error))
  return data
}

/** Follows a list to its end. */
async function toTheEnd<Page extends { next: string | null }>(
  ask: (before: { before?: string }) => Promise<Answer<Page>>,
): Promise<Page[]> {
  const pages: Page[] = []
  let next: string | null = null
  do {
    const page: Page = given(await ask(next === null ? {} : { before: next }))
    pages.push(page)
    next = page.next
  } while (next)
  return pages
}

/** In the order of the way. */
const UNDER_WAY = ['submitted', 'approved', 'reviewed', 'exported'] as const satisfies readonly ReportState[]
const MOST = 100
const PAID_AT_ONCE = 10

const reportsIn = (state: ReportState) =>
  toTheEnd((from) => api.GET('/api/reports', { params: { query: { state, details: true, limit: MOST, ...from } } }))

/** The last reports that were reimbursed, or those before a cursor. */
export async function paidReports(before?: string) {
  const query = { state: 'reimbursed' as const, limit: PAID_AT_ONCE, ...(before !== undefined && { before }) }
  return api.GET('/api/reports', { params: { query } })
}

export const readReceipt = (id: string) => api.GET('/api/receipts/{id}', { params: { path: { id } } })
export const readReport = (id: string) => api.GET('/api/reports/{id}', { params: { path: { id } } })

/**
 * The drafts of the list with their expenses, in the order of the page of a report: by day, then as they were made. An
 * expense whose report was sent between the two answers is in no draft here, and will be among those on their way.
 */
function withExpenses(drafts: readonly ListedReport[], open: readonly Expense[]): Draft[] {
  const held = Map.groupBy(open.toReversed(), ({ reportId }) => reportId)
  // One without a day comes last.
  const dayOf = ({ spentOn }: Expense) => spentOn ?? '9999'
  return drafts.map((report) => ({
    ...report,
    expenses: (held.get(report.id) ?? []).sort((a, b) => (dayOf(a) < dayOf(b) ? -1 : Number(dayOf(a) > dayOf(b)))),
  }))
}

/** Whether nothing at all was read on the receipt of an expense, so far. */
const isUnread = ({ findings }: Expense) => findings.some(({ kind, detail }) => kind === 'typed-by-hand' && !detail)

/**
 * Whether the receipt of an expense in no report still matters: that of one that is not complete can be read just now, and
 * one that was read can hold a doubt that the person has to settle.
 */
const isLookedAt = (expense: Expense) => expense.missing.length > 0 || !isUnread(expense)

/**
 * Asks for everything that the page shows. It fails when the lists of expenses or reports do: a person who has some is
 * never told that there are none. What only adds a word to a line is left out when it does not come.
 */
export async function loadHome(): Promise<Answer<Home>> {
  const open = { report: 'open', receipts: true, limit: MOST }
  try {
    const [openPages, draftPages, ...sentPages] = await Promise.all([
      toTheEnd((from) => api.GET('/api/expenses', { params: { query: { ...open, ...from } } })),
      reportsIn('draft'),
      ...UNDER_WAY.map(reportsIn),
    ])
    const [paid, recent, categories, account, reading, company, policy] = await Promise.all([
      paidReports().then(given),
      api.GET('/api/expenses', { params: { query: { limit: MOST } } }),
      api.GET('/api/categories'),
      api.GET('/api/bank-account'),
      api.GET('/api/reading'),
      api.GET('/api/companies/current'),
      api.GET('/api/policy'),
    ])
    const expenses = openPages.flatMap((page) => page.expenses)
    const loose = expenses.filter(({ reportId }) => reportId === null)
    const drafts = withExpenses(
      draftPages.flatMap(({ reports }) => reports),
      expenses,
    )
    // A report waits for each of its receipts that is being read. One that came back is not sent from here.
    const toSend = drafts.filter(({ returned }) => !returned).flatMap((draft) => draft.expenses)
    const lookedAt = new Set([...loose.filter(isLookedAt), ...toSend].map(({ receiptId }) => receiptId))
    const receipts = new Map(
      openPages
        .flatMap((page) => page.receipts ?? [])
        .filter(({ id }) => lookedAt.has(id))
        .map((receipt) => [receipt.id, receipt]),
    )
    const { on = false, keyOf, keyEnd } = reading.data ?? {}
    // A report that moved between two questions is in two answers. The later one of its way is right.
    const underWay = new Map(sentPages.flat().flatMap(({ reports }) => reports.map((report) => [report.id, report])))
    return {
      data: {
        loose,
        drafts,
        underWay: [...underWay.values()],
        paid: { reports: paid.reports, next: paid.next },
        owed: paid.owed,
        recent: recent.data?.expenses ?? [],
        receipts,
        categories: new Map((categories.data?.categories ?? []).map((category) => [category.id, category])),
        country: company.data?.country ?? null,
        taxMode: company.data?.taxMode,
        account: account.data ?? null,
        isReading: on,
        isKeyMissing: !on && keyOf === 'company' && keyEnd === null,
        hasPolicy: policy.data?.isSet ?? false,
        policyFacts: policy.data ? factsOfPolicy(policy.data) : EVERY_FACT,
      },
    }
  } catch (error) {
    return { error }
  }
}
