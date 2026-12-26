import { formatFigures, formatPriceIn, minorDigits, type RegionalLocale } from '@reimbear/core'

// How the pages of the settings write what they read, as the locale of the company does.

/** The name of a country from its ISO code. */
export function countryName(country: string, locale: RegionalLocale): string {
  return new Intl.DisplayNames(locale, { type: 'region' }).of(country) ?? country
}

/** The decimal text of a rate per kilometre, with its currency: `CHF 0.75`. Two decimals at least, and four at most. */
export function ratePerKm(perKm: string, currency: string, locale: RegionalLocale): string {
  return formatPriceIn(perKm, currency, locale, { least: 2, most: 4 })
}

/** An amount as a person types it, without its currency nor decimals that are zero: 2000 is `20`, 2050 is `20.50`. */
export function typedAmount(amount: number, currency: string, locale: RegionalLocale): string {
  // A whole amount is typed without its decimals.
  const isWhole = amount % 10 ** minorDigits(currency) === 0
  const figures = formatFigures(amount, currency, locale, { grouped: false })
  return isWhole ? figures.replace(/[.,]0+$/, '') : figures
}

/** A text field that was left empty holds nothing. */
export const orNull = (text: string): string | null => text.trim() || null
