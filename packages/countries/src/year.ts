import { type Distance, type MileageRule, mileageAmount } from '@reimbear/core'
import type { MileageOption } from './types.ts'

/** The rule of a trip, with whether a kilometre that was only started counts in full. */
export type TripRule = MileageRule & Pick<MileageOption, 'roundsUpKilometre'>

/** What a trip pays after the metres of the same year before it. */
export function tripAmount(rule: TripRule, trip: Distance & { metresBefore: number }): number {
  const metres = rule.roundsUpKilometre ? Math.ceil(trip.metres / 1_000) * 1_000 : trip.metres
  return mileageAmount(rule, { ...trip, metres })
}

/** What the year of a vehicle is worth: its trips one after the other, each by its own rule. */
export function yearAmount(trips: readonly (Distance & { rule: TripRule })[]): number {
  let metresBefore = 0
  let total = 0
  for (const { rule, ...distance } of trips) {
    total += tripAmount(rule, { ...distance, metresBefore })
    metresBefore += distance.metres
  }
  return total
}

/**
 * What a new trip is owed: what the year of its vehicle is worth with it, less what the other trips that count were
 * paid. A trip that was paid never changes, so once one was taken back, the others may have been paid by the wrong part
 * of the scale, and the next trip sets the year right. It can then be owed less than nothing.
 *
 * `year` holds every trip that counts, the new one too, in the order of their days, and `paid` is without the new one.
 */
export function tripOwed({ year, paid }: { year: Parameters<typeof yearAmount>[0]; paid: number }): {
  scale: number
  amount: number
} {
  const scale = yearAmount(year)
  return { scale, amount: scale - paid }
}
