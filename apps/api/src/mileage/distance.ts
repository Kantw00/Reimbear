import { type Distance, type DistanceUnit, inUnit, metresIn } from '@reimbear/core'
import { ApiError } from '../errors.ts'

/** A distance as a request has it: in metres, or in hundredths of a mile as it was typed. */
export type SentDistance = { metres?: number; hundredthsOfMile?: number }

/** A distance as it is stored. */
export type StoredDistance = { metres: number; hundredthsOfMile: number | null }

/** Whether a request says how far it is. */
export const hasDistance = ({ metres, hundredthsOfMile }: SentDistance): boolean =>
  metres !== undefined || hundredthsOfMile !== undefined

/**
 * The distance of a request in the unit that the company counts in, whichever one it came in: an older client knows only
 * metres, and a page can be open since before the company chose the other unit. `roundTrip` counts it twice, before
 * anything is rounded. `stored` is what the trip has: sent again as it is, its metres stay too.
 */
export function distanceOf(
  sent: SentDistance,
  unit: DistanceUnit,
  { roundTrip = false, stored }: { roundTrip?: boolean | undefined; stored?: Distance } = {},
): StoredDistance {
  const { metres, hundredthsOfMile } = sent
  const times = roundTrip ? 2 : 1
  if (metres !== undefined && hundredthsOfMile === undefined) return inUnit(unit, { metres: metres * times })
  if (hundredthsOfMile === undefined || metres !== undefined) throw new ApiError(400, 'INVALID_REQUEST')
  const typed = hundredthsOfMile * times
  if (stored && inUnit('mile', stored).hundredthsOfMile === typed) return distanceIn(unit, stored)
  return distanceIn(unit, { metres: metresIn(typed), hundredthsOfMile: typed })
}

/** A distance as an answer has it: that of a trip in kilometres has no miles. */
export const shownDistance = ({ metres, hundredthsOfMile }: Distance): SentDistance => ({
  metres,
  ...(hundredthsOfMile != null && { hundredthsOfMile }),
})

/** Only the distance, in a unit. */
function distanceIn(unit: DistanceUnit, { metres, hundredthsOfMile }: Distance): StoredDistance {
  return inUnit(unit, { metres, hundredthsOfMile })
}
