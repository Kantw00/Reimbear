import type { TFunction } from 'i18next'
import expenses from '../../../i18n/locales/en/expenses.json' with { type: 'json' }
import type { Option } from './trip.ts'

type Class = keyof typeof expenses.mileage.classes

/** The server can be newer than the page that is open. */
const isClass = (name: string): name is Class => Object.hasOwn(expenses.mileage.classes, name)

/** What tells an option apart from the others of the same kind of vehicle, or an empty text when nothing does. */
export function classWords(t: TFunction, { variant, system, purpose }: Option): string {
  const parts = [variant, system, purpose === 'reduced' ? purpose : null].filter((part) => part !== null)
  return parts.map((part) => (isClass(part) ? t(`expenses.mileage.classes.${part}`) : part)).join(', ')
}

export function distanceWords(language: string, metres: number): string {
  const kilometres = { style: 'unit', unit: 'kilometer', maximumFractionDigits: 3 } as const
  return new Intl.NumberFormat(language, kilometres).format(metres / 1_000)
}

/** What a kilometre pays, with every digit that counts. */
export function rateWords(language: string, perKm: string): string {
  const digits = { minimumFractionDigits: 2, maximumFractionDigits: 6 }
  return new Intl.NumberFormat(language, digits).format(perKm as Intl.StringNumericLiteral)
}

export function dayWords(language: string, day: string): string {
  // English alone would put the month first, as in the United States.
  return new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : language, { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(day),
  )
}

export function countryWords(language: string, country: string): string {
  return new Intl.DisplayNames(language, { type: 'region' }).of(country) ?? country
}
