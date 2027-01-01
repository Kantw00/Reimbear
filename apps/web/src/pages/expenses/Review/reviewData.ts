import type { paths } from '@reimbear/api-types'

export type Page = paths['/api/review']['get']['responses'][200]['content']['application/json']
export type Expense = Page['expenses'][number]
export type ReportHead = Expense['report']
export type BookingLine = Expense['lines'][number]
export type Correction = Omit<
  paths['/api/review/expenses/{id}']['patch']['requestBody']['content']['application/json'],
  'version'
>
/** A correction, made on the expense as it is when its turn comes. Null when nothing would change. */
export type Change = (now: Expense) => Correction | null

/** Where the reports stand that the table shows. Only those to review can be changed. */
export const SHOWN_STATES = ['approved', 'reviewed', 'exported', 'reimbursed'] as const
export type ShownState = (typeof SHOWN_STATES)[number]

/** A report with those of its expenses that are on the page, or an expense that was sent on its own. */
export type Group = { report: ReportHead; owner: string; expenses: Expense[] }

/** The expenses by report, in the order of the page. The answer to a correction replaces what the page said before. */
export function groupsOf(page: readonly Expense[], corrected: ReadonlyMap<string, Expense>): Group[] {
  const groups = new Map<string, Group>()
  for (const given of page) {
    const answer = corrected.get(given.id)
    const expense = answer && answer.version > given.version ? answer : given
    const group = groups.get(given.report.id)
    if (group) group.expenses.push(expense)
    else groups.set(given.report.id, { report: given.report, owner: given.owner.name, expenses: [expense] })
  }
  // The server orders the reports. Inside one, a day follows the other, as on the receipts of a trip.
  for (const { expenses } of groups.values()) {
    expenses.sort((a, b) => (a.spentOn ?? '').localeCompare(b.spentOn ?? ''))
  }
  return [...groups.values()]
}

/** Whether other pages, or days that are not shown, hold a part of the report. */
export const isCut = ({ report, expenses }: Group) => expenses.length < report.expenses

export const isFlagged = ({ findings, doubts }: Expense) => findings.length > 0 || doubts.length > 0

/** The names of the reading, by those of the expense. */
const DOUBTS = {
  merchant: 'merchant',
  country: 'country',
  date: 'spentOn',
  total: 'amount',
  currency: 'currency',
  taxes: 'taxes',
  tip: 'tip',
  kind: 'category',
} as const satisfies Record<Expense['doubts'][number], string>

export type Mark = { kind: 'changed' | 'typed' | 'confirmed' | 'doubted' | 'distance'; read: string | null }

const MARKS = new Map<string, Mark['kind']>([
  ['differs-from-reading', 'changed'],
  ['typed-by-hand', 'typed'],
  ['doubted-by-reading', 'confirmed'],
  ['distance-changed', 'distance'],
])

/** What whoever checks has to know of each field, by its name: what was read or measured before a person changed or typed it. */
export function marksOf({ findings, doubts }: Expense): Map<string, Mark> {
  const marks = new Map<string, Mark>()
  for (const name of doubts) marks.set(DOUBTS[name] ?? name, { kind: 'doubted', read: null })
  for (const { kind, detail } of findings) {
    const mark = MARKS.get(kind)
    if (mark) for (const { field, read } of detail?.fields ?? []) marks.set(field, { kind: mark, read })
  }
  return marks
}

/**
 * Whether 0 for this line means that no rate is known: the purchase was sent while the company kept its taxes as printed,
 * and accounting has entered a rate for none of its other lines since. The exported files say the same. The reversal of
 * a purchase answers as its original does. A trip has no tax, and its reversal names the trip too.
 */
export const isUnasked = ({ trip, report, lines }: Expense, { position }: BookingLine): boolean =>
  report.sentAsPrinted === true &&
  trip === null &&
  lines.every((line) => line.position === position || line.vatRate === 0)

export const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0)

export const vatOf = (expenses: readonly Expense[]) =>
  sum(expenses.flatMap(({ lines }) => lines.map(({ booked }) => booked.vat)))

/**
 * A line as it is sent back. Its accounts and its VAT are named, so that a change of one line leaves the others as they
 * are.
 */
const sentLine = ({ vatRate, gross, vat, account, vatAccount, recoveryPercent }: BookingLine) => ({
  ...{ vatRate, gross, vat, account, vatAccount, recoveryPercent },
})

/** Another rate for a line. Its VAT is not sent: the server calculates it. */
export const withRate =
  (position: number, vatRate: number): Change =>
  ({ lines }) => {
    if (lines.some((line) => line.position === position && line.vatRate === vatRate)) return null
    return {
      lines: lines.map((line) => {
        const { vat, ...rest } = sentLine(line)
        return line.position === position ? { ...rest, vatRate } : { ...rest, vat }
      }),
    }
  }

export const withVat =
  (position: number, vat: number): Change =>
  ({ lines }) => {
    if (lines.some((line) => line.position === position && line.vat === vat)) return null
    return { lines: lines.map((line) => (line.position === position ? { ...sentLine(line), vat } : sentLine(line))) }
  }

/** The category decides on the accounts, so a line that has some of its own gives them up. */
export const withCategory =
  (categoryId: string): Change =>
  ({ category, lines }) => {
    if (category?.id === categoryId) return null
    if (lines.every(({ account, vatAccount }) => account === null && vatAccount === null)) return { categoryId }
    return { categoryId, lines: lines.map((line) => ({ ...sentLine(line), account: null, vatAccount: null })) }
  }

export const withProject =
  (projectId: string | null): Change =>
  ({ project }) =>
    (project?.id ?? null) === projectId ? null : { projectId }
