import { type DistanceUnit, formatNumber, formatPrice, type RegionalLocale } from '@reimbear/core'
import type { TFunction } from 'i18next'
import expenses from '../../../i18n/locales/en/expenses.json' with { type: 'json' }
import type { Estimate, Option } from './trip.ts'

type Class = keyof typeof expenses.mileage.classes

/** The server can be newer than the page that is open. */
const isClass = (name: string): name is Class => Object.hasOwn(expenses.mileage.classes, name)

/** What tells an option apart from the others of the same kind of vehicle, or an empty text when nothing does. */
export function classWords(t: TFunction, locale: RegionalLocale, { variant, system, purpose }: Option): string {
  const parts = [variant, system, purpose === 'reduced' ? purpose : null].filter((part) => part !== null)
  return parts
    .map((part) => {
      if (!isClass(part)) return part
      // The numbers of the name: `1201-to-1500-cc-or-electric`.
      const [n = '', to = ''] = (part.match(/\d+/g) ?? []).map((digits) => formatNumber(Number(digits), locale))
      return t(`expenses.mileage.classes.${part}`, { n, to })
    })
    .join(', ')
}

/** What a unit pays. */
export type Price = { amount: string; per: DistanceUnit }

/** What a rule pays first, which tells a rate from another one. */
export function priceOf(rule: Estimate['rule']): Price {
  if ('perMile' in rule) return { amount: rule.perMile, per: 'mile' }
  return { amount: (rule.kind === 'rate' ? rule.perKm : rule.bands[0]?.perKm) ?? '', per: 'km' }
}

/**
 * What a kilometre or a mile pays, with every digit that counts. Beside a distance in the other unit it says which: a
 * company that counts in miles can pay by the kilometre.
 */
export function rateWords(t: TFunction, locale: RegionalLocale, { amount, per }: Price, unit: DistanceUnit): string {
  const rate = formatPrice(amount, locale, { least: 2, most: 6 })
  return per === unit ? rate : t(`expenses.mileage.slip.${per === 'mile' ? 'perMile' : 'perKm'}`, { rate })
}

export function countryWords(locale: RegionalLocale, country: string): string {
  return new Intl.DisplayNames(locale, { type: 'region' }).of(country) ?? country
}
