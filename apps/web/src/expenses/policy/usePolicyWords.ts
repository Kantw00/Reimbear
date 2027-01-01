import { formatAmount } from '@reimbear/core'
import { useMemo } from 'react'
import { useLocale, useTranslation } from '../../i18n/index.ts'
import { writePercent } from '../../i18n/percent.ts'
import { writeLimit } from '../limits.ts'
import type { Limit } from './answer.ts'

/** What a limit is for. The city is that of the expense, whichever place the amount was entered for. */
export type LimitFor = Pick<Limit, 'unit' | 'meal' | 'times'> & { city: string | null }

type Excess = { limit: Pick<Limit, 'unit'>; excess: number; percent: number | null }

type Options = {
  /** The currency of the company. */
  currency: string
  /** For whoever approves: to the last digit, and with the share of the limit. */
  exact?: boolean
}

/** How the limits of the policy are written wherever an expense is shown. */
export function usePolicyWords({ currency, exact = false }: Options) {
  const { t } = useTranslation()
  const locale = useLocale()
  return useMemo(() => {
    const amount = (value: number) =>
      exact ? formatAmount(value, currency, locale) : writeLimit(value, currency, locale)

    /** What the limit is for, as in "Limit for a night in Zurich". */
    function per({ unit, meal, times, city }: LimitFor): string {
      if (unit === 'night') {
        return city === null
          ? t('policy.sum.per.night', { count: times })
          : t('policy.sum.per.nightIn', { count: times, city })
      }
      if (unit === 'person') return t('policy.sum.per.person', { count: times })
      if (unit === 'meal') return t(`policy.sum.per.${meal ?? 'expense'}`)
      return t(`policy.sum.per.${unit}`)
    }

    /** "CHF 38 above the limit", and of a sum what it is the sum of. */
    function above({ limit: { unit }, excess, percent }: Excess): string {
      const isSum = unit === 'day' || unit === 'month' || unit === 'year'
      const words = t(`policy.sum.above.${isSum ? unit : 'one'}`, { amount: amount(excess) })
      return exact && percent !== null ? `${words} (${writePercent(percent * 100, locale)})` : words
    }

    return { amount, per, above }
  }, [t, locale, currency, exact])
}

export type PolicyWords = ReturnType<typeof usePolicyWords>
