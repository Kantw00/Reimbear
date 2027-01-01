import { plainMerchant } from './rules.ts'

/**
 * What a rule of the policy does. `inform`: the employee reads it, nobody else is told, and it leaves no trace. `warn`
 * and `block` are those of a finding. A rule that is off has the level null.
 */
export const POLICY_LEVELS = ['inform', 'warn', 'block'] as const
export type PolicyLevel = (typeof POLICY_LEVELS)[number]

export const MEALS = ['breakfast', 'lunch', 'dinner'] as const
export type Meal = (typeof MEALS)[number]

/** What an amount of the policy is for, beside a category: a meal, all meals of a day, a person at a table, a night. */
export const AMOUNT_SUBJECTS = [...MEALS, 'day', 'guests', 'night'] as const
export type AmountSubject = (typeof AMOUNT_SUBJECTS)[number]

export const LIMIT_UNITS = ['expense', 'person', 'day', 'month', 'year'] as const
export type LimitUnit = (typeof LIMIT_UNITS)[number]

export const TRAVEL_CLASSES = ['economy', 'premium-economy', 'business', 'first'] as const
export type TravelClass = (typeof TRAVEL_CLASSES)[number]

export const TRAIN_CLASSES = ['second', 'first'] as const
export type TrainClass = (typeof TRAIN_CLASSES)[number]

export const TRAVELS_BY = ['flight', 'train'] as const
export type TravelsBy = (typeof TRAVELS_BY)[number]

/** From how far a flight is long, unless a company enters another distance. */
export const LONG_FLIGHT_KM = 3_500

/**
 * A city, a whole country when the city is null, or everywhere when the country is null too. `cityId` is the number of
 * the city in the list of cities, by which it is the same one in every language. A city that was typed has none.
 */
export type PolicyPlace = { country: string | null; city: string | null; cityId: number | null }

/** Amounts are in the currency of the company, in its smallest unit. */
export type PolicyAmount = PolicyPlace & { subject: AmountSubject; amount: number }

/** A further limit, for what is spent in one category. `category` is its identifier. */
export type PolicyLimit = { category: string; unit: LimitUnit; amount: number; level: PolicyLevel | null }

/** What counts for a team in place of the general rule. The level stays that of the rule. */
export type PolicyException =
  | PolicyAmount
  | { subject: 'limit'; category: string; unit: LimitUnit; amount: number }
  | { subject: 'short-flight' | 'long-flight'; travelClass: TravelClass }

/** A ticket is bought when the expense is entered, so a rule about booking early never blocks. */
export type FlightRule = { level: 'inform' | 'warn' | null; days: number | null; travelClass: TravelClass | null }

/** The policy of a company as it counts for one person: `exceptions` are those of the team of that person, if any. */
export type Policy = {
  meals: { level: PolicyLevel | null }
  guests: { level: PolicyLevel | null }
  hotels: { level: PolicyLevel | null }
  hotelBooking: { level: 'inform' | null; days: number | null }
  shortFlight: FlightRule
  longFlight: FlightRule
  longFlightFromKm: number
  train: { level: 'inform' | null; travelClass: TrainClass | null }
  amounts: readonly PolicyAmount[]
  limits: readonly PolicyLimit[]
  exceptions: readonly PolicyException[]
}

/** What an expense says of itself for the policy. Null: nobody said it. A trip by car has none of them. */
export type ExpenseFacts = {
  meal: Meal | null
  /** At the table, the employee included. */
  people: number | null
  nights: number | null
  city: string | null
  cityId: number | null
  travelsBy: TravelsBy | null
  fromCity: string | null
  fromCityId: number | null
  toCity: string | null
  toCityId: number | null
  /**
   * As somebody said it, also when it is the day of the expense. Null means only that nobody said it: the day of the
   * expense never proves that a booking was late.
   */
  bookedOn: string | null
  departsOn: string | null
  /** In a straight line between the two cities. */
  distanceKm: number | null
}

/** Those of an expense of which nobody said anything. */
export const NO_FACTS: Readonly<ExpenseFacts> = {
  ...{ meal: null, people: null, nights: null, city: null, cityId: null, travelsBy: null, fromCity: null },
  ...{ fromCityId: null, toCity: null, toCityId: null, bookedOn: null, departsOn: null, distanceKm: null },
}

/** Why an amount counts: it is the one of the city, of its country, or of everywhere else, and maybe of the team. */
export type CountedAmount = PolicyPlace & {
  amount: number
  by: 'city' | 'country' | 'everywhere'
  isOfTeam: boolean
}

/** Whether two cities are the same: by their numbers when both have one, else by their country and their name. */
export function isSameCity(one: PolicyPlace, other: PolicyPlace): boolean {
  if (one.city === null || other.city === null) return false
  if (one.cityId !== null && other.cityId !== null) return one.cityId === other.cityId
  // First what costs nothing: a policy can hold 2,000 cities.
  if (one.country !== other.country) return false
  const name = plainMerchant(one.city)
  return name !== '' && name === plainMerchant(other.city)
}

/**
 * The amount that counts at a place, or null when there is none: that of the city, else that of the country, else that
 * of everywhere. At each step the amount of the team takes the place of the general one, and of no other: a team with
 * more for "everywhere else" still has the general amount of Zurich.
 *
 * A city is one step, whether it is found by its number or by its name: the amount of a team can have been typed where
 * the general one was chosen from the list.
 */
export function amountFor(policy: Policy, subject: AmountSubject, place: PolicyPlace): CountedAmount | null {
  const isFor = (each: PolicyException): each is PolicyAmount => each.subject === subject
  const lists = [
    { amounts: policy.exceptions.filter(isFor), isOfTeam: true },
    { amounts: policy.amounts.filter(isFor), isOfTeam: false },
  ]
  const steps = [
    {
      by: 'city',
      // The number of a city says more than its name, which another one can have.
      find: (amounts: PolicyAmount[]) =>
        amounts.find(({ cityId }) => cityId !== null && cityId === place.cityId) ??
        amounts.find((each) => isSameCity(each, place)),
    },
    {
      by: 'country',
      find: (amounts: PolicyAmount[]) =>
        amounts.find(({ city, country }) => city === null && country !== null && country === place.country),
    },
    { by: 'everywhere', find: (amounts: PolicyAmount[]) => amounts.find(({ country }) => country === null) },
  ] as const
  for (const { by, find } of steps) {
    for (const { amounts, isOfTeam } of lists) {
      const found = find(amounts)
      if (found) {
        const { amount, country, city, cityId } = found
        return { amount, country, city, cityId, by, isOfTeam }
      }
    }
  }
  return null
}

/** What a further limit comes to for the person. */
export function limitFor(policy: Policy, limit: PolicyLimit): { amount: number; isOfTeam: boolean } {
  const own = policy.exceptions.find(
    (each) => each.subject === 'limit' && each.category === limit.category && each.unit === limit.unit,
  )
  return own?.subject === 'limit' ? { amount: own.amount, isOfTeam: true } : { amount: limit.amount, isOfTeam: false }
}

export type FlightLength = 'short' | 'long'

/** The class of a flight for the person. Null when the policy names none. */
export function classFor(policy: Policy, length: FlightLength): { travelClass: TravelClass; isOfTeam: boolean } | null {
  for (const each of policy.exceptions) {
    if (each.subject === `${length}-flight` && 'travelClass' in each) {
      return { travelClass: each.travelClass, isOfTeam: true }
    }
  }
  const { travelClass } = length === 'long' ? policy.longFlight : policy.shortFlight
  return travelClass && { travelClass, isOfTeam: false }
}
