import { minorDigits } from '@reimbear/core'

// How the pages of the settings write what they read, in the language of the interface.

/** `2026-03-12` as a person reads it: `12 March 2026`. */
export function longDay(day: string, language: string): string {
  // British order for English: the companies are in Europe.
  const locale = language === 'en' ? 'en-GB' : language
  return new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))
}

/** The name of a country from its ISO code. */
export function countryName(country: string, language: string): string {
  return new Intl.DisplayNames(language, { type: 'region' }).of(country) ?? country
}

/** A VAT rate in hundredths of a percent: 810 is `8.1%`. */
export function percentOf(rate: number, language: string): string {
  return new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 2 }).format(rate / 10_000)
}

/** The decimal text of a rate per kilometre, with its currency: `CHF 0.75`. Two decimals at least, and four at most. */
export function ratePerKm(perKm: string, currency: string, language: string): string {
  return new Intl.NumberFormat(language, {
    style: 'currency',
    currency,
    currencyDisplay: 'code',
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(perKm as Intl.StringNumericLiteral)
}

/** An amount as a person types it, without its currency nor decimals that are zero: 2000 is `20`, 2050 is `20.50`. */
export function typedAmount(amount: number, currency: string, language: string): string {
  const digits = minorDigits(currency)
  const exact = `${amount}e-${digits}` as Intl.StringNumericLiteral
  return new Intl.NumberFormat(language, {
    useGrouping: false,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    trailingZeroDisplay: 'stripIfInteger',
  }).format(exact)
}

/** A text field that was left empty holds nothing. */
export const orNull = (text: string): string | null => text.trim() || null
