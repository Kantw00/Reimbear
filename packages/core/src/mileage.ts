import type { AnyCountry } from './country-codes.ts'
import { assertDistance, type Distance, MILLIMETRES_IN_MILE } from './distance.ts'
import { divideRounded, minorDigits, parseDecimal, parseSignedDecimal } from './money.ts'
import type { MileageBand, MileageRule } from './rates.ts'

/**
 * What a trip pays to a person who has already driven `metresBefore` for the company in the same calendar year.
 *
 * With a rate, each trip is rounded on its own and pays the same all year. With a scale, a trip pays the total of the
 * year after it less the total before it. Both totals are rounded, so the trips of a year add up to the scale exactly.
 *
 * A rate by the mile pays the miles that the trip has. Only a trip without any is calculated from its metres.
 */
export function mileageAmount(rule: MileageRule, trip: Distance & { metresBefore: number }): number {
  assertDistance(trip.metres, METRES)
  assertDistance(trip.metresBefore, METRES)
  const digits = minorDigits(rule.currency)
  if ('perMile' in rule) return mileAmount(trip, rule.perMile, digits)
  if (rule.kind === 'rate') return distanceAmount(trip.metres, rule.perKm, '0', digits)

  assertBands(rule.bands)
  const metresAfter = trip.metres + trip.metresBefore
  assertDistance(metresAfter, METRES)
  return yearAmount(rule.bands, metresAfter, digits) - yearAmount(rule.bands, trip.metresBefore, digits)
}

/** The same rule paid `percent` more. The decimals are all kept: rounding belongs to the amount of a trip. */
export function withSupplement(rule: MileageRule, percent: number): MileageRule {
  if ('perMile' in rule) return { ...rule, perMile: increase(rule.perMile, percent) }
  if (rule.kind === 'rate') return { ...rule, perKm: increase(rule.perKm, percent) }
  const bands = rule.bands.map((band) => ({
    ...band,
    perKm: increase(band.perKm, percent),
    plus: increase(band.plus, percent),
  }))
  return { ...rule, bands }
}

const METRES = 'the distance in metres'

function assertBands(bands: readonly MileageBand[]): void {
  const ends = bands.map((band) => band.upToKm ?? Number.POSITIVE_INFINITY)
  const ascending = ends.every((end, index) => index === 0 || end > (ends[index - 1] ?? 0))
  if (!ascending || ends.at(-1) !== Number.POSITIVE_INFINITY) {
    throw new RangeError('The bands of a mileage scale must go up, and only the last one has no upper end')
  }
}

/** What a year of this distance pays in total. A year without a trip pays nothing, whatever the first band adds. */
function yearAmount(bands: readonly MileageBand[], metres: number, digits: number): number {
  if (metres === 0) return 0
  const band = bands.find(({ upToKm }) => upToKm === null || metres <= upToKm * 1_000)
  if (!band) throw new RangeError(`No band of the mileage scale covers ${metres} metres`)
  return distanceAmount(metres, band.perKm, band.plus, digits)
}

/** `metres / 1000 × perKm + plus`, in the smallest unit of a currency with this number of decimals. */
function distanceAmount(metres: number, perKm: string, plus: string, digits: number): number {
  const rate = parseDecimal(perKm)
  const fixed = parseSignedDecimal(plus)
  const rateScale = 10n ** BigInt(rate.decimals)
  const fixedScale = 10n ** BigInt(fixed.decimals)
  const amount = BigInt(metres) * rate.digits * fixedScale + 1_000n * fixed.digits * rateScale
  return divideRounded(amount * 10n ** BigInt(digits), 1_000n * rateScale * fixedScale)
}

/** `miles × perMile`, in the smallest unit of a currency with this number of decimals. */
function mileAmount({ metres, hundredthsOfMile }: Distance, perMile: string, digits: number): number {
  const rate = parseDecimal(perMile)
  const scale = 10n ** BigInt(rate.decimals)
  const pays = rate.digits * 10n ** BigInt(digits)
  if (hundredthsOfMile == null) return divideRounded(BigInt(metres) * 1_000n * pays, MILLIMETRES_IN_MILE * scale)
  assertDistance(hundredthsOfMile, 'the distance in hundredths of a mile')
  return divideRounded(BigInt(hundredthsOfMile) * pays, 100n * scale)
}

/** `value × (100 + percent) / 100` as an exact decimal text, without zeros at its end. */
function increase(value: string, percent: number): string {
  if (value.startsWith('-')) return `-${increase(value.slice(1), percent)}`
  const base = parseDecimal(value)
  const more = parseDecimal(String(percent))
  const factor = 100n * 10n ** BigInt(more.decimals) + more.digits
  const decimals = base.decimals + more.decimals + 2
  const digits = String(base.digits * factor).padStart(decimals + 1, '0')
  return `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`.replace(/\.?0+$/, '')
}

/**
 * Countries that we have no rules for and whose official figure is another one from some distance of the year on. An own
 * rate is one number, so whoever sets one there is told. Read on 31 December 2026:
 * - Canada, from 5,000 km:
 *   https://www.canada.ca/en/department-finance/news/2026/12/government-announces-the-2027-automobile-deduction-limits-and-expense-benefit-rates-for-businesses.html
 * - Iceland, from 10,000 km and from 20,000 km:
 *   https://www.stjornarradid.is/efst-a-baugi/frettir/stok-frett/2026/05/31/Akstursgjald-rikisstarfsmanna-auglysing-nr.-1-2026/
 * - New Zealand, from a first tier on:
 *   https://www.ird.govt.nz/income-tax/income-tax-for-businesses-and-organisations/types-of-business-expenses/claiming-vehicle-expenses/kilometre-rates-2025-2026
 * - The United Kingdom, from 10,000 miles:
 *   https://www.gov.uk/government/publications/rates-and-allowances-travel-mileage-and-fuel-allowances/travel-mileage-and-fuel-rates-and-allowances
 */
const WITH_STEPS: ReadonlySet<AnyCountry> = new Set(['CA', 'GB', 'IS', 'NZ'])

/** Whether the official figure of a country without rules of ours is known to change with the distance of the year. */
export function hasUnknownSteps(country: AnyCountry): boolean {
  return WITH_STEPS.has(country)
}
