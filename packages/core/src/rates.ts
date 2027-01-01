/** A value and the day it came into force, as `YYYY-MM-DD`. It holds until the next value of its list starts. */
export type Dated<T> = { from: string; value: T }

/** VAT rates in hundredths of a percent: 8.1% is 810. The reduced rates go from the highest to the lowest. */
export type VatRates = { standard: number; reduced: readonly number[] }

/**
 * What a kilometre pays, or a mile. The amounts are decimal texts in the currency of the rule, such as `'0.75'`, so that
 * no digit is lost before the rounding at the end. A rate by the mile is never turned into one by the kilometre.
 */
export type MileageRule = KilometreRule | { kind: 'rate'; currency: string; perMile: string }

/** What a kilometre pays, the same all year or by a yearly scale. Every official rate that we know is one of these. */
export type KilometreRule =
  { kind: 'rate'; currency: string; perKm: string } | { kind: 'scale'; currency: string; bands: readonly MileageBand[] }

/**
 * One band of a yearly scale: a year of `d` kilometres that ends in this band pays `d × perKm + plus` in total. The
 * last band has no upper end. `plus` is negative where a band pays more by the kilometre than the one before it.
 */
export type MileageBand = { upToKm: number | null; perKm: string; plus: string }
