import { type Country, type Dated, isCountry, type VatRates } from '@reimbear/core'
import { RULES } from './data/index.ts'
import type { CountryRules, MileageOption } from './types.ts'

/** The period that applies when the one of the country is not confirmed: the longest that is common in Europe. */
const CAUTIOUS_RETENTION_YEARS = 10

/** Nobody has entered the VAT rates of a country for a day this far back. */
export class RatesUnknown extends Error {
  override readonly name = 'RatesUnknown'
  readonly country: Country
  readonly date: string

  constructor(country: Country, date: string) {
    super(`The VAT rates of ${country} on ${date} are not known`)
    this.country = country
    this.date = date
  }
}

/** Everything known about a country, with its sources. */
export function rulesOf(country: Country): CountryRules {
  if (!isCountry(country)) throw new RangeError(`${JSON.stringify(country)} is not a country that Reimbear covers`)
  return RULES[country]
}

/** The VAT rates in force on a day, written `YYYY-MM-DD`. Throws `RatesUnknown` before the first known day. */
export function vatRatesOn(country: Country, date: string): VatRates {
  const rates = valueOn(rulesOf(country).vat, date)
  if (!rates) throw new RatesUnknown(country, date)
  return rates
}

/**
 * Tells whether a receipt of a day can show this VAT rate, in hundredths of a percent. Zero always can, because every
 * country exempts some purchases. Throws `RatesUnknown` before the first known day, for every rate: a receipt of that
 * day is neither right nor wrong.
 */
export function isKnownRate(country: Country, date: string, rate: number): boolean {
  const { standard, reduced } = vatRatesOn(country, date)
  return rate === 0 || rate === standard || reduced.includes(rate)
}

/**
 * The mileage options in force on a day, or `null` when no rate is confirmed: the company then sets its own. The last
 * known options answer for every later day, so look at `knownUntil`.
 */
export function mileageOn(country: Country, date: string): readonly MileageOption[] | null {
  return valueOn(rulesOf(country).mileage ?? [], date) ?? null
}

/** What a fully electric vehicle adds to the mileage rule on a day, in percent, or `null` where it adds nothing. */
export function electricSupplementOn(country: Country, date: string): number | null {
  return valueOn(rulesOf(country).electricSupplementPercent ?? [], date) ?? null
}

/** How many years a company of this country keeps a receipt. */
export function retentionYears(country: Country): number {
  return rulesOf(country).retentionYears ?? CAUTIOUS_RETENTION_YEARS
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
