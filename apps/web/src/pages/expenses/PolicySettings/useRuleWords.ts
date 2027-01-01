import { type AnyCountry, formatNumber } from '@reimbear/core'
import { writeLimit } from '../../../expenses/limits.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { countryName } from '../configure/format.ts'
import type { Category } from '../configure/types.ts'
import { type Context, inUnitOf, type LimitKey } from './draft.ts'
import type { Exception, Policy, TravelClass } from './policyTypes.ts'

type Rule = Partial<Exception>
type RuleWords = { policy: Policy; categories: readonly Category[]; context: Context }

/** How the pages of the policy name a rule, and write what it says. */
export function useRuleWords({ policy, categories, context }: RuleWords) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { currency, distanceUnit } = context

  const amountOf = (amount: number) => writeLimit(amount, currency, locale)
  const distanceOf = (km: number) =>
    t(`policySettings.distance.${distanceUnit}`, { distance: formatNumber(inUnitOf(distanceUnit, km), locale) })
  const classOf = (travelClass: TravelClass) => t(`policySettings.classes.${travelClass}`)

  function nameOfLimit({ categoryId, unit }: LimitKey): string {
    const category = [...categories, ...policy.categories].find(({ id }) => id === categoryId)
    return t(`policySettings.limits.names.${unit}`, { name: category?.name ?? t('policySettings.history.category') })
  }

  /** A rule that a team can have its own answer to. */
  function nameOfRule({ subject, country = null, city = null, categoryId, unit }: Rule): string {
    const place = city ?? (country === null ? null : countryName(country as AnyCountry, locale))
    switch (subject) {
      case 'night':
        return place === null ? t('policySettings.teams.hotelElsewhere') : t('policySettings.teams.hotel', { place })
      case 'short-flight':
        return t('policySettings.teams.short', { distance: distanceOf(policy.rules.longFlightFromKm) })
      case 'long-flight':
        return t('policySettings.teams.long', { distance: distanceOf(policy.rules.longFlightFromKm) })
      case 'limit':
        return nameOfLimit({ categoryId: categoryId ?? '', unit: unit ?? 'expense' })
      case undefined:
        return t('policySettings.history.rule')
      default: {
        const name = t(`policySettings.subjects.${subject}`)
        return place === null ? name : `${name}, ${place}`
      }
    }
  }

  const nameOfException = (rule: Rule) => {
    const team = policy.teams?.find(({ id }) => id === rule.teamId)?.name ?? t('policySettings.history.team')
    return `${team}, ${nameOfRule(rule)}`
  }
  return { amountOf, distanceOf, classOf, nameOfLimit, nameOfRule, nameOfException }
}
