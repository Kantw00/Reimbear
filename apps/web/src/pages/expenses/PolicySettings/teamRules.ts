import { LIMIT_UNITS } from '@reimbear/core'
import type { Exception, HotelPlace, LimitUnit, Policy, TravelClass } from './policyTypes.ts'

// The rules of the policy that a team can have its own answer to, with what counts for everybody.

type Subject = Exception['subject']
/** What a rule is about. What its subject does not need is null. */
export type RuleKey = Pick<Exception, 'subject' | 'country' | 'city' | 'cityId' | 'categoryId' | 'unit'>

export type TeamRule = RuleKey & {
  id: string
  group: 'hotels' | 'flights' | 'meals' | 'limits'
  /** An amount or a class. Null: there is none for everybody. */
  amount: number | null
  travelClass: TravelClass | null
  /** Whether the rule is off for everybody, and then for the team too. */
  isOff: boolean
  /** One of the many cities of a region of the official list, which a choice does not offer. */
  isInRegion: boolean
}

const NOTHING = {
  country: null,
  city: null,
  cityId: null,
  categoryId: null,
  unit: null,
  amount: null,
  travelClass: null,
}

export const keyOf = ({ subject, country, city, cityId, categoryId, unit }: RuleKey) =>
  [subject, country, cityId ?? city?.toLowerCase() ?? '', categoryId, unit].join('|')

const rule = (group: TeamRule['group'], isOff: boolean, part: { subject: Subject } & Partial<TeamRule>): TeamRule => {
  const whole = { ...NOTHING, isInRegion: false, ...part }
  return { ...whole, id: keyOf(whole), group, isOff }
}

const MEALS = ['breakfast', 'lunch', 'dinner', 'day'] as const

/** Every rule that has an answer for everybody, in the order of the sheet. */
export function teamRulesOf({ rules }: Policy, places: readonly HotelPlace[]): TeamRule[] {
  const { meals, guests, hotels, shortFlight, longFlight, limits } = rules
  const nights = places.map(({ country, city, cityId, amount, region }) =>
    rule('hotels', hotels.level === null, {
      ...{ subject: 'night', country, city, cityId, amount, isInRegion: region !== undefined },
    }),
  )
  const flight = (subject: 'short-flight' | 'long-flight', { level, travelClass }: Policy['rules']['shortFlight']) =>
    rule('flights', level === null, { subject, travelClass })
  return [
    ...nights,
    flight('short-flight', shortFlight),
    flight('long-flight', longFlight),
    ...meals.amounts.flatMap(({ country, ...amounts }) =>
      MEALS.filter((meal) => amounts[meal] !== null).map((subject) =>
        rule('meals', meals.level === null, { subject, country, amount: amounts[subject] }),
      ),
    ),
    ...(guests.amount === null
      ? []
      : [rule('meals', guests.level === null, { subject: 'guests', amount: guests.amount })]),
    ...limits.map(({ categoryId, unit, amount, level }) =>
      rule('limits', level === null, { subject: 'limit', categoryId, unit, amount }),
    ),
  ]
}

/** The rule that an exception stands in for. Its place can have left the list since. */
export function ruleFor(exception: Exception, rules: readonly TeamRule[]): TeamRule {
  const same = rules.find(({ id }) => id === keyOf(exception))
  if (same) return same
  const typed = rules.find(
    ({ subject, country, city }) =>
      subject === 'night' &&
      exception.subject === 'night' &&
      city !== null &&
      country === exception.country &&
      city.toLowerCase() === exception.city?.toLowerCase(),
  )
  if (typed) return typed
  const isOff = rules.some(({ subject }) => subject === exception.subject)
    ? rules.some(({ subject, isOff }) => subject === exception.subject && isOff)
    : false
  const { subject, country, city, cityId, categoryId, unit } = exception
  const group = subject === 'night' ? 'hotels' : subject === 'limit' ? 'limits' : 'meals'
  return rule(group, isOff, { subject, country, city, cityId, categoryId, unit })
}

/** What an amount is for: a night, a person, or the time of a limit. */
export function perOf({ subject, unit }: Pick<RuleKey, 'subject' | 'unit'>): 'night' | LimitUnit | null {
  if (subject === 'night') return 'night'
  if (subject === 'limit') return LIMIT_UNITS.find((each) => each === unit) ?? null
  return subject === 'short-flight' || subject === 'long-flight' ? null : 'person'
}
