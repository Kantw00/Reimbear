import type { RegionalLocale, TrainClass, TravelClass } from '@reimbear/core'
import { formatNumber } from '@reimbear/core'
import { useMemo } from 'react'
import { writeLimit } from '../../../expenses/limits.ts'
import { writeDay } from '../../../i18n/days.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import type { Ask } from './policyRoutes.ts'

const METRES_IN_MILE = 1_609.344
/** So many administrators are named. More would be a list to choose from, and not an answer. */
const NAMED = 3

/** A distance in whole kilometres, in the unit of the company. */
export function writeDistance(km: number, unit: 'km' | 'mile', locale: RegionalLocale): string {
  const value = unit === 'mile' ? Math.round((km * 1_000) / METRES_IN_MILE) : km
  return formatNumber(value, locale, { style: 'unit', unit: unit === 'mile' ? 'mile' : 'kilometer' })
}

/** What the page writes again and again, in the language of the person and the money and the unit of the company. */
export function useWords({ currency, distanceUnit }: { currency: string; distanceUnit: 'km' | 'mile' }) {
  const { t } = useTranslation()
  const locale = useLocale()
  return useMemo(
    () => ({
      amount: (amount: number) => writeLimit(amount, currency, locale),
      distance: (km: number) => writeDistance(km, distanceUnit, locale),
      day: (day: string) => writeDay(day, locale),
      travelClass: (travelClass: TravelClass) => t(`policy.page.classes.${travelClass}`),
      trainClass: (travelClass: TrainClass) => t(`policy.page.trains.${travelClass}`),
      /** Whom to talk to where a rule blocks, by name. Null when there is nobody else. */
      ask(people: Ask | null): string | null {
        if (people === null) return null
        const { manager, administrators } = people
        const others = new Intl.ListFormat(locale, { type: 'disjunction' }).format(administrators.slice(0, NAMED))
        if (manager === null) return others === '' ? null : t('policy.page.ask.others', { others })
        return others === ''
          ? t('policy.page.ask.manager', { manager })
          : t('policy.page.ask.both', { manager, others })
      },
    }),
    [t, locale, currency, distanceUnit],
  )
}

export type Words = ReturnType<typeof useWords>
