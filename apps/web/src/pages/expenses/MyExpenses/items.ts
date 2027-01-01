import type { KeptReading } from '@reimbear/reading'
import { isBlank } from '../NewExpense/facts.ts'
import { factsAsked } from '../NewExpense/policyUse.ts'
import { type ContentRead, contentRead } from './contentRead.ts'
import type { Draft, Expense, Home, ListedReport, Receipt } from './load.ts'

/** An expense that is with the person, and the report that was made for it if it was ever sent on its own. */
export type OwnExpense = { expense: Expense; reportId: string | null; reading: ReadingNow }

/** Where the reading of a receipt stands, for the person who waits for it. */
export type ReadingNow =
  | { state: 'none' | 'running' | 'failed' }
  /** `doubts` are the fields that the person has to confirm. */
  | { state: 'done'; fields: FieldsRead; doubts: number }

type FieldsRead = KeptReading

export type Item =
  /** A report or an expense that came back, with the words of whoever returned it. */
  | { kind: 'returned'; report: Draft; isRefused: boolean; reason: string | null }
  /** An expense that is not complete, and what saving it would write if its receipt was read without a doubt. */
  | { kind: 'unfinished'; own: OwnExpense; read: ContentRead | null }

/** A report that was not sent, with its receipts that are being read, and how many fields are to be confirmed in it. */
export type OwnReport = { report: Draft; expenses: OwnExpense[]; beingRead: string[]; doubts: number }

export type Sorted = {
  /** What only the person can do: what came back, then the receipts of now, then what is not complete. */
  waiting: Item[]
  /** Complete expenses in no report, and reports that were not sent. */
  ready: OwnExpense[]
  reports: OwnReport[]
}

/** The fields of a reading that can be doubtful, by the names under which a person confirms them. */
const READ_FIELDS = ['merchant', 'country', 'date', 'total', 'currency', 'taxes', 'tip', 'kind'] as const

/** Puts what is with the person where the page shows it. */
export function sortOut(home: Home): Sorted {
  const { loose, drafts } = home
  const waiting: Item[] = []
  const reports: OwnReport[] = []
  const own = loose.map((expense) => ({ expense, reportId: null as string | null }))
  for (const report of drafts) {
    const [expense] = report.expenses
    // The report of an expense that left it stays empty: nothing can be done with it.
    if (report.single && !expense) continue
    const back = report.returned
    if (back) waiting.push({ kind: 'returned', report, isRefused: back.action === 'refuse', reason: back.reason })
    else if (report.single && expense) own.push({ expense, reportId: report.id })
    else {
      const expenses = report.expenses.map((each) => ({
        ...{ expense: each, reportId: report.id },
        reading: readingOf(each, home),
      }))
      reports.push({
        ...{ report, expenses },
        beingRead: expenses.filter(isRunning).flatMap(({ expense }) => expense.receiptId ?? []),
        doubts: expenses.reduce((sum, { reading }) => sum + doubtsOf(reading), 0),
      })
    }
  }
  const all = own.map((each) => ({ ...each, reading: readingOf(each.expense, home) }))
  const unfinished = all.filter(({ expense, reading }) => expense.missing.length > 0 || doubtsOf(reading) > 0)
  const order = [...unfinished.filter(isRunning), ...unfinished.filter((each) => !isRunning(each))]
  return {
    waiting: [
      ...waiting,
      ...order.map((each) => ({ kind: 'unfinished' as const, own: each, read: contentRead(each, home) })),
    ],
    ready: all.filter((each) => !unfinished.includes(each)),
    reports,
  }
}

const doubtsOf = (reading: ReadingNow) => (reading.state === 'done' ? reading.doubts : 0)
export const isRunning = ({ reading }: OwnExpense) => reading.state === 'running'

/** Whether the reading of a receipt is still to end. It starts once the pages can be seen, if receipts are read at all. */
export function isBeingRead({ reading, preview }: Receipt, isReading: boolean): boolean {
  if (reading === null) return isReading && preview.state === 'pending'
  return reading.state === 'waiting' || reading.state === 'running'
}

function readingOf(expense: Expense, { receipts, isReading, categories, policyFacts }: Home): ReadingNow {
  const receipt = expense.receiptId === null ? undefined : receipts.get(expense.receiptId)
  if (!receipt) return { state: 'none' }
  if (isBeingRead(receipt, isReading)) return { state: 'running' }
  const { reading } = receipt
  if (reading === null) return { state: 'none' }
  if (reading.state === 'failed' || reading.fields === null) return { state: 'failed' }
  // The server wrote them, from an answer that it had checked.
  const fields = reading.fields as FieldsRead
  const isDoubtful = (name: (typeof READ_FIELDS)[number]) =>
    !fields[name].certain && fields[name].value !== null && !expense.confirmedFields.includes(name)
  // A fact for the policy is only asked about in an expense that says one, under a category that it counts for.
  const kind = (expense.categoryId !== null && categories.get(expense.categoryId)?.kind) || null
  const asked = factsAsked(policyFacts, { kind, travelsBy: expense.travelsBy, read: fields.facts })
  const doubtfulFacts = asked.filter(
    (name) =>
      fields.facts?.[name]?.certain === false && !isBlank(expense[name]) && !expense.confirmedFields.includes(name),
  )
  return { state: 'done', fields, doubts: READ_FIELDS.filter(isDoubtful).length + doubtfulFacts.length }
}

/** The names of an expense, as the server names one that is sent on its own. Null while nobody knows. */
export function nameOf({ merchant, merchantLatin, trip }: Expense, reading?: ReadingNow): string | null {
  if (trip) return `${trip.from} – ${trip.to}`
  const read = reading?.state === 'done' ? reading.fields : null
  return merchantLatin ?? merchant ?? read?.merchantLatin ?? read?.merchant.value ?? null
}

/** What was paid, by currency, when some of it was not in that of the company. */
export function paidIn(expenses: readonly Expense[], companyCurrency: string): Map<string, number> {
  const sums = new Map<string, number>()
  for (const { currency, amount } of expenses) {
    if (currency === null || amount === null || currency === companyCurrency) continue
    sums.set(currency, (sums.get(currency) ?? 0) + amount)
  }
  return sums
}

/** The expenses of a report that is with somebody else, when all of them are among the last ones of the person. */
export function expensesOf({ id, count }: ListedReport, recent: readonly Expense[]): Expense[] | null {
  const held = recent.filter(({ reportId }) => reportId === id)
  return held.length === count ? held : null
}

/** The rule that keeps an expense from being sent, or else one that only asks for a look. Flags are for the approver. */
export function ruleOf({ findings }: Expense) {
  const rules = findings.filter(({ kind }) => isRule(kind))
  const found = rules.find(({ level }) => level === 'block') ?? rules[0]
  return found && { kind: found.kind as RuleKind, stops: found.level === 'block', finding: found }
}

const RULES = ['limit', 'policy-amount', 'policy-booking', 'receipt-required', 'max-delay', 'duplicate'] as const
export type RuleKind = (typeof RULES)[number]
const isRule = (kind: string): kind is RuleKind => (RULES as readonly string[]).includes(kind)

export const stopsSending = ({ missing, findings }: Expense) =>
  missing.length > 0 || findings.some(({ level }) => level === 'block')
