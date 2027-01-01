import type { AnyCountry } from './country-codes.ts'

/**
 * How each of our languages is written: the usual way first, then in the other countries where it is at home. English
 * is that of Europe, with the day before the month, and in Switzerland it has the figures of the country.
 */
const LOCALES = {
  de: ['de-DE', 'de-AT', 'de-CH'],
  en: ['en-GB', 'en-CH'],
  fr: ['fr-FR', 'fr-BE', 'fr-CH', 'fr-LU'],
  it: ['it-IT', 'it-CH'],
} as const

type Language = keyof typeof LOCALES

/**
 * A language as a country writes it, for `Intl`. What writes a number, an amount or a day takes one of these and not a
 * language: the language alone would write as another country does.
 */
export type RegionalLocale = (typeof LOCALES)[Language][number]

/**
 * How numbers, amounts and days are written for a person who reads `language`, in a company of `country`. Where no
 * company is known, the language alone decides. A language that we do not have counts as English.
 */
export function localeOf(language: string, country: AnyCountry | null): RegionalLocale {
  const locales: readonly RegionalLocale[] = LOCALES[Object.hasOwn(LOCALES, language) ? (language as Language) : 'en']
  const [usual = 'en-GB'] = locales
  return locales.find((locale) => locale === `${language}-${country}`) ?? usual
}
