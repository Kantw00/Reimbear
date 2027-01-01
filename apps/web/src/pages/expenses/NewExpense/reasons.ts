import type { Expense } from './form.ts'

/** The rules of a company that let an expense through when its owner gives a reason. */
const EXPLAINED = ['receipt-required', 'limit', 'policy-amount', 'policy-booking', 'max-delay', 'duplicate'] as const
export type Explained = (typeof EXPLAINED)[number]
/** What was typed on this page, by rule. */
export type Reasons = Partial<Record<Explained, string>>

type Found = Expense['findings']

export const explainedOf = (findings: Found): Explained[] =>
  EXPLAINED.filter((kind) => findings.some((finding) => finding.kind === kind && finding.level === 'warn'))

/** What was said of the same thing when the expense was last sent, or an empty text. */
export const saidOf = (findings: Found, kind: Explained): string =>
  findings.find((finding) => finding.kind === kind && finding.explanation)?.explanation ?? ''
