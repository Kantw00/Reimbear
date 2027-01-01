import type { paths } from '@reimbear/api-types'
import type { ReportState } from '@reimbear/core'
import type { FoundByPolicy } from '../../../expenses/policy/useFound.ts'
import { isSentBack, type SentBackStep } from '../../../expenses/SentBack/SentBackBefore.tsx'

/** A report as its page gets it. */
export type WholeReport = paths['/api/reports/{id}']['get']['responses'][200]['content']['application/json']
export type ReportExpense = WholeReport['expenses'][number]
/** An expense that is in no report. It has no comments: nobody else has seen it. */
export type LooseExpense =
  paths['/api/expenses']['get']['responses'][200]['content']['application/json']['expenses'][number]
export type Finding = ReportExpense['findings'][number]
export type Comment = WholeReport['comments'][number]
export type Step = WholeReport['steps'][number]

/** A report is a choice: what was sent on its own is never called one. */
export type Thing = 'report' | 'expense'
export const thingOf = ({ single }: Pick<WholeReport, 'single'>): Thing => (single ? 'expense' : 'report')

export const REPORT_STATES = [
  'draft',
  'submitted',
  'approved',
  'reviewed',
  'exported',
  'reimbursed',
] as const satisfies readonly ReportState[]

/** The states on the way of a report. A reversing entry is made by accounting: it was never a draft, sent or approved. */
export const wayOf = ({ reversesId }: Pick<WholeReport, 'reversesId'>): readonly ReportState[] =>
  reversesId === null ? REPORT_STATES : REPORT_STATES.slice(REPORT_STATES.indexOf('reviewed'))

/** Who gave a draft back to its owner and why, or null when it did not come back, or its owner took it back. */
export function sentBackBy({ state, steps }: WholeReport): SentBackStep | null {
  const last = steps.at(-1)
  return state === 'draft' && last && isSentBack(last) ? last : null
}

/** The steps of the way that the report is on now: what came before it was last a draft is over. */
export function currentSteps({ steps }: WholeReport): Step[] {
  return steps.slice(Math.max(steps.map(({ to }) => to).lastIndexOf('draft'), 0))
}

/** When it reached each state on that way. A first approval of two leaves it sent. */
export function reachedAt(report: WholeReport): Partial<Record<ReportState, string>> {
  const reached: Partial<Record<ReportState, string>> = {}
  for (const { to, at } of currentSteps(report)) reached[to] ??= at
  return reached
}

/** What keeps an expense from being sent. */
export const isHeld = ({ missing, findings }: Pick<ReportExpense, 'missing' | 'findings'>): boolean =>
  missing.length > 0 || findings.some(({ level }) => level === 'block')

const RULES = ['limit', 'policy-amount', 'policy-booking', 'receipt-required', 'max-delay', 'duplicate'] as const

/** An expense as far as a question about what a rule found in it goes. */
export type Explainable = Pick<ReportExpense, 'id' | 'merchant' | 'merchantLatin'> & {
  trip: { from: string; to: string } | null
  policy?: ReportExpense['policy']
  findings: readonly (FoundByPolicy & Pick<Finding, 'level' | 'explanation'>)[]
}
export type ToExplain = { expense: Explainable; kind: (typeof RULES)[number] }

/** Where a rule of the company warns, and the person can say why it is so. A rule that finds two things asks once. */
export function warnedBy(expenses: readonly Explainable[]): ToExplain[] {
  return expenses.flatMap((expense) =>
    RULES.filter((rule) => expense.findings.some(({ kind, level }) => kind === rule && level === 'warn')).map(
      (kind) => ({ expense, kind }),
    ),
  )
}

/** What its owner said of the same thing when the expense was last sent. */
export const saidOf = ({ expense, kind }: ToExplain): string =>
  expense.findings.find((finding) => finding.kind === kind && finding.explanation !== null)?.explanation ?? ''
