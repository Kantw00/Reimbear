import type { paths } from '@reimbear/api-types'

type Submission = paths['/api/expenses/submit']['post']['requestBody']['content']['application/json']
export type Explanation = Submission['explanations'][number]

/** The rules of a company that let an expense through when its owner gives a reason. */
const EXPLAINED = ['receipt-required', 'limit', 'policy-amount', 'policy-booking', 'max-delay', 'duplicate'] as const

type Found = { id: string; findings: readonly { kind: string; explanation: string | null }[] }

/**
 * What the owner of these expenses said of what was found, when they were last sent. It goes along when they are sent
 * again from a place that asks nothing: otherwise whoever approves would no longer read it. A rule that finds two things
 * is explained once.
 */
export function saidBefore(expenses: readonly Found[]): Explanation[] {
  return expenses.flatMap(({ id, findings }) =>
    EXPLAINED.flatMap((kind) => {
      const text = findings.find((finding) => finding.kind === kind && finding.explanation)?.explanation
      return text ? [{ expenseId: id, kind, text }] : []
    }),
  )
}
