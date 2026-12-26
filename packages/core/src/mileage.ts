import { assertWhole, divideRounded, minorDigits, parseDecimal, parseSignedDecimal } from './money.ts'
import type { MileageBand, MileageRule } from './rates.ts'

/**
 * What a trip pays to a person who has already driven `metresBefore` for the company in the same calendar year.
 *
 * With a rate, each trip is rounded on its own and pays the same all year. With a scale, a trip pays the total of the
 * year after it less the total before it. Both totals are rounded, so the trips of a year add up to the scale exactly.
 */
export function mileageAmount(rule: MileageRule, trip: { metres: number; metresBefore: number }): number {
  assertDistance(trip.metres)
  assertDistance(trip.metresBefore)
  const digits = minorDigits(rule.currency)
  if (rule.kind === 'rate') return distanceAmount(trip.metres, rule.perKm, '0', digits)

  assertBands(rule.bands)
  const metresAfter = trip.metres + trip.metresBefore
  assertDistance(metresAfter)
  return yearAmount(rule.bands, metresAfter, digits) - yearAmount(rule.bands, trip.metresBefore, digits)
}

/** The same rule paid `percent` more. The decimals are all kept: rounding belongs to the amount of a trip. */
export function withSupplement(rule: MileageRule, percent: number): MileageRule {
  if (rule.kind === 'rate') return { ...rule, perKm: increase(rule.perKm, percent) }
  const bands = rule.bands.map((band) => ({
    ...band,
    perKm: increase(band.perKm, percent),
    plus: increase(band.plus, percent),
  }))
  return { ...rule, bands }
}

function assertDistance(metres: number): void {
  assertWhole(metres, 'the distance in metres')
  if (metres < 0) throw new RangeError(`A distance cannot be negative: ${metres}`)
}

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
