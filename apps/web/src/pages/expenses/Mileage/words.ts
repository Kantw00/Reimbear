import { formatNumber, formatPrice, type RegionalLocale } from '@reimbear/core'
import type { TFunction } from 'i18next'
import expenses from '../../../i18n/locales/en/expenses.json' with { type: 'json' }
import type { Option } from './trip.ts'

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

export function distanceWords(locale: RegionalLocale, metres: number): string {
  const kilometres = { style: 'unit', unit: 'kilometer', maximumFractionDigits: 3 } as const
  return formatNumber(metres / 1_000, locale, kilometres)
}

/** What a kilometre pays, with every digit that counts. */
export function rateWords(locale: RegionalLocale, perKm: string): string {
  return formatPrice(perKm, locale, { least: 2, most: 6 })
}

export function countryWords(locale: RegionalLocale, country: string): string {
  return new Intl.DisplayNames(locale, { type: 'region' }).of(country) ?? country
}
