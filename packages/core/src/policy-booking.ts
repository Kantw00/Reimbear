import { dayNumber, dayOf } from './days.ts'
import { isInEurope } from './europe.ts'
import type { ExpenseFacts, FlightLength, Policy } from './policy.ts'

/** Where a flight goes, as far as it is known. The countries are those of the two cities. */
export type FlightPath = { distanceKm: number | null; fromCountry: string | null; toCountry: string | null }

/**
 * Whether a flight is long: more than the distance of the policy in a straight line, and not within Europe. Null when
 * what is known does not tell.
 */
export function flightLength(
  { longFlightFromKm }: Pick<Policy, 'longFlightFromKm'>,
  { distanceKm, fromCountry, toCountry }: FlightPath,
): FlightLength | null {
  if (fromCountry !== null && toCountry !== null && isInEurope(fromCountry) && isInEurope(toCountry)) return 'short'
  if (distanceKm === null) return null
  if (distanceKm <= longFlightFromKm) return 'short'
  return fromCountry === null || toCountry === null ? null : 'long'
}

/** The last day that is early enough. As many days before the departure as the policy asks for are in time. */
export const lastDayToBook = (departsOn: string, days: number): string => dayOf(dayNumber(departsOn) - days)

/** `spentOn` is the day of the expense, which can be that of an invoice or a payment. */
export type Booking = Pick<ExpenseFacts, 'bookedOn' | 'departsOn'> & FlightPath & { spentOn: string | null }

/** What the policy cannot do without to tell whether a flight was booked in time. */
export type MissingBookingFact = 'departure' | 'cities' | 'booking-day'

/**
 * The answer for a flight. `late` is true only when that is certain, and `missing` then empty. `days` are those between
 * the day that counts as the booking and the departure.
 */
export type BookingAnswer = {
  level: 'inform' | 'warn'
  length: FlightLength | null
  /** Null as long as it is not known whether the flight is long. */
  asked: number | null
  days: number | null
  lastDay: string | null
  late: boolean
  missing: MissingBookingFact[]
}

/**
 * Whether a flight was booked early enough. Null when no rule asks for it.
 *
 * The day of the expense is never earlier than that of the booking. So it can prove that a booking was in time, and
 * never that it was late: the day of the booking is then asked for.
 */
export function checkBooking(policy: Policy, booking: Booking): BookingAnswer | null {
  const length = flightLength(policy, booking)
  const rules = length === null ? [policy.shortFlight, policy.longFlight] : [policy[`${length}Flight`]]
  const inForce = rules.flatMap(({ level, days }) => (level === null || days === null ? [] : [{ level, days }]))
  const [strictest] = inForce.toSorted((one, other) => other.days - one.days)
  if (!strictest) return null

  const { departsOn, bookedOn, spentOn } = booking
  const asked = length === null ? null : strictest.days
  const answer = {
    ...{ level: strictest.level, length, asked },
    days: null,
    lastDay: departsOn === null || asked === null ? null : lastDayToBook(departsOn, asked),
    late: false,
  }
  if (departsOn === null) return { ...answer, missing: length === null ? ['departure', 'cities'] : ['departure'] }

  const from = bookedOn ?? spentOn
  const days = from === null ? null : dayNumber(departsOn) - dayNumber(from)
  // Early enough for a long flight is early enough for any.
  if (days !== null && days >= strictest.days) return { ...answer, days, missing: [] }
  // Nobody books after the departure: such a day is that of an invoice, or it is wrong.
  const isCertain = bookedOn !== null && days !== null && days >= 0
  const missing: MissingBookingFact[] = [
    ...(length === null ? (['cities'] as const) : []),
    ...(isCertain ? [] : (['booking-day'] as const)),
  ]
  return { ...answer, days: isCertain ? days : null, late: missing.length === 0, missing }
}
