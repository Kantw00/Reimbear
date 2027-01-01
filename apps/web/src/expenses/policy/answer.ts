import type { paths } from '@reimbear/api-types'

type Expense = paths['/api/expenses/{id}']['get']['responses'][200]['content']['application/json']

/** What the policy of the company says of an expense. */
export type ExpensePolicy = NonNullable<Expense['policy']>
export type AmountAnswer = ExpensePolicy['amounts'][number]
export type Booking = NonNullable<ExpensePolicy['booking']>
export type Limit = AmountAnswer['allowed'][number]
export type MissingFact = AmountAnswer['missing'][number] | Booking['missing'][number]

/** An amount above a limit, with all that leads to it, so that nobody has to work anything out. */
export type Above = {
  rule: AmountAnswer['rule']
  level: AmountAnswer['level']
  limit: Limit
  excess: number
  percent: number | null
}

const SEVERITY = { block: 0, warn: 1, inform: 2 } as const

/** What is above a limit: what blocks comes first, then what is above it by most. */
export function aboveIn(policy: ExpensePolicy | null): Above[] {
  return (policy?.amounts ?? [])
    .flatMap(({ rule, level, allowed, above }): Above[] => {
      const limit = above && allowed.find(({ unit }) => unit === above.unit)
      return above && limit ? [{ rule, level, limit, excess: above.excess, percent: above.percent }] : []
    })
    .sort((one, other) => SEVERITY[one.level] - SEVERITY[other.level] || other.excess - one.excess)
}

/** The facts without which a limit or a booking was not checked, each once. A rule that only informs checks nothing. */
export function missingIn(policy: ExpensePolicy | null): MissingFact[] {
  const rules = [...(policy?.amounts ?? []), ...(policy?.booking ? [policy.booking] : [])]
  return [...new Set(rules.flatMap(({ level, missing }): MissingFact[] => (level === 'inform' ? [] : missing)))]
}

/** What the rules of a company find. The receipt, the delay and duplicates stand in its policy as the limits do. */
const RULES: readonly string[] = [
  ...['limit', 'policy-amount', 'policy-booking', 'receipt-required', 'max-delay', 'duplicate'],
]

type Judged = { policy: ExpensePolicy | null; findings: readonly { kind: string }[] }

/** Whether all that the policy asks for is known, and kept. Where no rule applies, there is nothing to say. */
export const isWithin = ({ policy, findings }: Judged): boolean =>
  policy !== null &&
  missingIn(policy).length === 0 &&
  aboveIn(policy).length === 0 &&
  !policy.booking?.late &&
  !findings.some(({ kind }) => RULES.includes(kind))

/** The two kinds of finding that the policy makes. Each is explained once, however many limits are exceeded. */
export const POLICY_KINDS = ['policy-amount', 'policy-booking'] as const
export type PolicyKind = (typeof POLICY_KINDS)[number]
export const isOfPolicy = (kind: string): kind is PolicyKind => (POLICY_KINDS as readonly string[]).includes(kind)
