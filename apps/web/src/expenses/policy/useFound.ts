import { formatAmount } from '@reimbear/core'
import { useLocale, useTranslation } from '../../i18n/index.ts'
import { writePercent } from '../../i18n/percent.ts'
import { writeLimit } from '../limits.ts'
import { aboveIn, type ExpensePolicy, type Limit } from './answer.ts'
import { usePolicyWords } from './usePolicyWords.ts'

/** What a finding of the policy holds: the rule as it was when the expense was sent, and what was compared with it. */
export type FoundByPolicy = {
  kind: string
  rule?:
    | {
        unit?: Limit['unit']
        meal?: Limit['meal']
        currency?: string
        flight?: 'short' | 'long' | null
        days?: number
      }
    | null
    | undefined
  detail?: { policy?: Compared }
}
type Compared = {
  city?: string | null
  times?: number
  limit?: number
  counted?: number
  excess?: number
  percent?: number | null
  days?: number
}

/**
 * The findings with their rules, which the list of the expenses of a person leaves out: what the policy says now has
 * them too. Each limit is taken once, so that two with the same figures are both named.
 */
export function withRulesOf<Found extends FoundByPolicy>(
  findings: readonly Found[],
  policy: ExpensePolicy | null,
): Found[] {
  if (policy === null) return [...findings]
  const left = aboveIn(policy)
  return findings.map((finding) => {
    if (finding.rule) return finding
    if (finding.kind === 'policy-booking') {
      const { flight, asked } = policy.booking ?? {}
      return flight && asked ? { ...finding, rule: { flight, days: asked } } : finding
    }
    const { limit, counted, excess, times } = finding.detail?.policy ?? {}
    const at = left.findIndex(
      (above) =>
        above.excess === excess &&
        above.limit.limit === limit &&
        above.limit.counted === counted &&
        above.limit.times === times,
    )
    const [above] = finding.kind === 'policy-amount' && at >= 0 ? left.splice(at, 1) : []
    if (!above) return finding
    const { unit, meal } = above.limit
    return { ...finding, rule: { unit, meal, currency: policy.currency } }
  })
}

/** What the policy found, in a sentence with its figures. Null for another finding, or for one without them. */
export function useFoundByPolicy(): (finding: FoundByPolicy) => string | null {
  const { t } = useTranslation()
  const locale = useLocale()
  const { per } = usePolicyWords({ currency: '' })
  return ({ kind, rule, detail }) => {
    const compared = detail?.policy
    if (!rule || !compared) return null
    if (kind === 'policy-booking') {
      const { flight, days: asked } = rule
      if (!flight || asked === undefined || compared.days === undefined) return null
      const title = t('policy.booked.title', { count: compared.days })
      return `${title}. ${t(`policy.booked.${flight}`, { count: asked })}`
    }
    const { limit, counted, excess, percent = null, times = 1, city = null } = compared
    const { unit, meal = null, currency } = rule
    if (kind !== 'policy-amount' || unit === undefined || currency === undefined) return null
    if (limit === undefined || counted === undefined || excess === undefined) return null
    const money = (amount: number) => formatAmount(amount, currency, locale)
    const above = t('policy.sum.above.one', { amount: money(excess) })
    return t('policy.sum.found', {
      above: percent === null ? above : `${above} (${writePercent(percent * 100, locale)})`,
      counted: money(counted),
      limit: money(limit),
      per: per({ unit, meal, times, city }),
    })
  }
}

/**
 * The words of a mark on the line of a list, with the amount above the limit of the policy where there is one. The
 * limits of companies without a policy say none, as before.
 */
export function useFlagWithAmount(): (flag: string, finding: Omit<FoundByPolicy, 'rule'>, currency: string) => string {
  const { t } = useTranslation()
  const locale = useLocale()
  return (flag, { kind, detail }, currency) => {
    const excess = detail?.policy?.excess
    if (kind !== 'policy-amount' || excess === undefined) return flag
    return t('policy.sum.flag', { flag, amount: writeLimit(excess, currency, locale) })
  }
}
