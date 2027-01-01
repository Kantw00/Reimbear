import { type AnyCountry, type Country, type Dated, isAnyCountry, isCountry, type VatRates } from '@reimbear/core'
import { RULES } from './data/index.ts'
import type { CountryRules, MileageOption } from './types.ts'

/** The period that applies when the one of a country with rules is not confirmed: the longest that is common in Europe. */
const CAUTIOUS_RETENTION_YEARS = 10

/** The VAT rates of a country are not known for a day: it is too far back, or we have no rules for the country. */
export class RatesUnknown extends Error {
  override readonly name = 'RatesUnknown'
  readonly country: AnyCountry
  readonly date: string

  constructor(country: AnyCountry, date: string) {
    super(`The VAT rates of ${country} on ${date} are not known`)
    this.country = country
    this.date = date
  }
}

/**
 * Everything known about a country, with its sources. For one without rules of ours that is nothing, and the empty rules
 * say so: no VAT, no mileage, no period. Whatever a company there needs, it enters.
 */
export function rulesOf(country: AnyCountry): CountryRules {
  if (isCountry(country)) return RULES[country]
  if (!isAnyCountry(country)) throw new RangeError(`${JSON.stringify(country)} is not a country`)
  return {
    country,
    vat: [],
    mileage: null,
    electricSupplementPercent: null,
    retentionYears: null,
    checked: false,
    sources: [],
  }
}

/** The VAT rates in force on a day, written `YYYY-MM-DD`. Throws `RatesUnknown` where none are known. */
export function vatRatesOn(country: AnyCountry, date: string): VatRates {
  const rates = valueOn(rulesOf(country).vat, date)
  if (!rates) throw new RatesUnknown(country, date)
  return rates
}

/**
 * Tells whether a receipt of a day can show this VAT rate, in hundredths of a percent. Zero always can, because every
 * country exempts some purchases. Throws `RatesUnknown` before the first known day, for every rate: a receipt of that
 * day is neither right nor wrong.
 */
export function isKnownRate(country: AnyCountry, date: string, rate: number): boolean {
  const { standard, reduced } = vatRatesOn(country, date)
  return rate === 0 || rate === standard || reduced.includes(rate)
}

/**
 * The mileage options in force on a day, or `null` when no rate is confirmed: the company then sets its own. The last
 * known options answer for every later day, so look at `knownUntil`.
 */
export function mileageOn(country: AnyCountry, date: string): readonly MileageOption[] | null {
  return valueOn(rulesOf(country).mileage ?? [], date) ?? null
}

/** What a fully electric vehicle adds to the mileage rule on a day, in percent, or `null` where it adds nothing. */
export function electricSupplementOn(country: AnyCountry, date: string): number | null {
  return valueOn(rulesOf(country).electricSupplementPercent ?? [], date) ?? null
}

/**
 * How many years a company of this country keeps a receipt, at least. Null for a country without rules of ours: no number
 * is safe everywhere, and until the company enters one, nothing of it may be erased.
 */
export function retentionYears(country: Country): number
export function retentionYears(country: AnyCountry): number | null
export function retentionYears(country: AnyCountry): number | null {
  const { retentionYears: years } = rulesOf(country)
  return isCountry(country) ? (years ?? CAUTIOUS_RETENTION_YEARS) : years
}

function valueOn<T>(list: readonly Dated<T>[], date: string): T | undefined {
  if (!isDay(date)) throw new RangeError(`${JSON.stringify(date)} is not a day written YYYY-MM-DD`)
  // Texts in this format sort like the days they name.
  return list.findLast((entry) => entry.from <= date)?.value
}

function isDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false
  const day = new Date(`${text}T00:00:00Z`)
  // February 30 becomes a day of March, which gives another text.
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(text)
}
