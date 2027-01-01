import { tripAmount, tripOwed } from '@reimbear/countries'
import { ApiError } from '../errors.ts'
import type { PayRule } from './rules.ts'
import { byDay, type CountedTrip, metresOf, paidFor } from './submitted.ts'

type NewTrip = Pick<CountedTrip, 'expenseId' | 'spentOn' | 'createdAt' | 'metres' | 'hundredthsOfMile'> & {
  rule: PayRule
  /** The place of the trip in the year of its vehicle. */
  metresBefore: number
}

/** What a trip is paid, and where that comes from when the scale gives something else at its place. */
export type Owed = {
  amount: number
  /** What the scale gives at its place in the year, for this trip alone. */
  alone: number
  /** How far the vehicle was driven in the year, with this trip. */
  metres: number
  /** What the scale gives for that. */
  scale: number
  /** What the other trips of the year were paid. */
  paid: number
}

/**
 * What a new trip is paid, beside the trips of the same vehicle and year that count. It sets the year right: after a trip
 * was taken back, the others may have been paid by the wrong part of the scale, and they never change. A trip that is
 * worth nothing by itself is refused, as a few hundred metres can be.
 */
export function owedFor(trip: NewTrip, counted: readonly CountedTrip[]): Owed {
  const alone = tripAmount(trip.rule, trip)
  if (alone <= 0) throw new ApiError(400, 'INVALID_REQUEST')
  const paid = paidFor(counted)
  const { scale, amount } = tripOwed({ year: [...counted, trip].sort(byDay), paid })
  return { amount, alone, metres: metresOf(counted) + trip.metres, scale, paid }
}

/** Whether whoever approves the trip has to be told why it is paid this. Up to a tenth, the year explains itself. */
export const isFarFromAlone = ({ amount, alone }: Owed): boolean => amount <= 0 || Math.abs(amount - alone) * 10 > alone
