import { type ExpenseFacts, MEALS, NO_FACTS, policySubjectOf } from '@reimbear/core'
import type { ReadFacts } from '@reimbear/reading'
import { MEAL_SUBJECTS, type PolicySheet } from '../Policy/policyRoutes.ts'

// What an expense says for the policy of the company, as far as a receipt can tell it.

/** These facts in a form, by the names that the content of an expense has. A city has its number beside it. */
export type FormFacts = Omit<ExpenseFacts, 'people' | 'distanceKm'>

/** The facts as fields of a form: a city and its number are one. */
export type FactField = keyof ReadFacts
export const FACT_FIELDS = [
  'meal',
  'city',
  'nights',
  'travelsBy',
  'fromCity',
  'toCity',
  'bookedOn',
  'departsOn',
] as const satisfies readonly FactField[]

export const isFactField = (name: string): name is FactField => (FACT_FIELDS as readonly string[]).includes(name)

const CITIES = ['city', 'fromCity', 'toCity'] as const
/** The server takes a name without its number for a city that was typed. */
export const CITY_PAIRS = CITIES.map((name) => [name, `${name}Id`] as const)

export function factsIn(source: FormFacts): FormFacts {
  const { meal, nights, city, cityId, travelsBy, fromCity, fromCityId, toCity, toCityId, bookedOn, departsOn } = source
  return { meal, nights, city, cityId, travelsBy, fromCity, fromCityId, toCity, toCityId, bookedOn, departsOn }
}

export const noFacts: FormFacts = factsIn(NO_FACTS)

/** The facts by which a rule of the policy goes, also one that only informs, for each kind of expense. */
export type PolicyFacts = Record<'meal' | 'hotel' | 'journey', readonly FactField[]>

const NO_RULE: PolicyFacts = { meal: [], hotel: [], journey: [] }

/**
 * For a policy that could not be asked for. Without the facts, whoever approves would be told that the person took them
 * out, and a fact that no rule uses is told to nobody.
 */
export const EVERY_FACT: PolicyFacts = {
  meal: ['meal', 'city'],
  hotel: ['city', 'nights'],
  journey: ['travelsBy', 'fromCity', 'toCity', 'bookedOn', 'departsOn'],
}

/** The server tells whoever approves about the same facts, where a rule warns or blocks. */
export function factsOfPolicy(policy: Pick<PolicySheet, 'isSet' | 'rules' | 'nights' | 'team'> | null): PolicyFacts {
  // Without a policy, the old rules can be in force, which ask for none of these.
  if (policy === null || !policy.isSet) return NO_RULE
  const { meals, guests, hotels, shortFlight, longFlight } = policy.rules
  const { elsewhere, places } = policy.nights
  const ofTeam = (subjects: readonly string[]) =>
    policy.team?.exceptions.filter(({ subject }) => subjects.includes(subject)) ?? []
  const hasMeals = ofTeam(MEALS).length > 0 || MEALS.some((meal) => meals.amounts.some((line) => line[meal] !== null))
  // A meal, a whole day or a guest can have another amount elsewhere.
  const mealPlaces = [
    ...(meals.level === null ? [] : [...meals.amounts.filter(hasAmount), ...ofTeam(MEAL_SUBJECTS)]),
    ...(guests.level === null ? [] : ofTeam(['guests'])),
  ]
  const hasNights = elsewhere !== null || places > 0 || ofTeam(['night']).length > 0
  const isAskedWhenBooked = [shortFlight, longFlight].some(({ level, days }) => level !== null && days !== null)
  return {
    meal: [
      ...(meals.level !== null && hasMeals ? (['meal'] as const) : []),
      ...(mealPlaces.some(({ country }) => country !== null) ? (['city'] as const) : []),
    ],
    hotel: hotels.level !== null && hasNights ? ['city', 'nights'] : [],
    journey: isAskedWhenBooked ? ['travelsBy', 'fromCity', 'toCity', 'bookedOn', 'departsOn'] : [],
  }
}

const hasAmount = (line: PolicySheet['rules']['meals']['amounts'][number]) =>
  MEAL_SUBJECTS.some((subject) => line[subject] !== null)

/** Those of an expense under a category of this kind, and no others are filled in. One is often for trains and flights. */
export function factsFor(policy: PolicyFacts, kind: string | null): readonly FactField[] {
  if (kind === 'train' || kind === 'flight') return policy.journey
  const subject = policySubjectOf(kind)
  return subject === null ? [] : policy[subject]
}

type Asked = Pick<FormFacts, 'travelsBy'> & { kind: string | null; read: ReadFacts | undefined }

/**
 * The facts whose doubt the person has to settle, as on the server: those of the category, and under any other one what
 * is said of a flight.
 */
export function factsAsked(policy: PolicyFacts, { kind, travelsBy, read }: Asked): readonly FactField[] {
  const ofFlight = (name: FactField) =>
    policy.journey.includes(name) &&
    (travelsBy === 'flight' || (name === 'travelsBy' && read?.travelsBy?.value === 'flight'))
  const ofCategory = factsFor(policy, kind)
  return FACT_FIELDS.filter((name) => ofCategory.includes(name) || ofFlight(name))
}

/** What a fact that was read puts in the form. */
export function patchOf(name: FactField, facts: ReadFacts): Partial<FormFacts> | null {
  if (name !== 'city' && name !== 'fromCity' && name !== 'toCity') {
    const value = facts[name]?.value
    return value === undefined ? null : { [name]: value }
  }
  const city = facts[name]?.value
  return city === undefined ? null : { [name]: city.name, [`${name}Id`]: city.id }
}

/** A field in which nothing is said, or nothing any more. */
export const isBlank = (value: string | number | null): boolean => value === null || value === ''

/** How a fact in the form stands beside what was read. A reading from before there were policies says nothing. */
export function compareFact(
  name: FactField,
  form: FormFacts,
  facts: ReadFacts | undefined,
): 'empty' | 'same' | 'other' {
  const now = form[name]
  if (facts === undefined) return 'same'
  const read = patchOf(name, facts)
  if (isBlank(now)) return read === null ? 'same' : 'empty'
  if (read === null) return 'other'
  if (name === 'city' || name === 'fromCity' || name === 'toCity') {
    const [id, readId] = [form[`${name}Id`], read[`${name}Id`] ?? null]
    // One city has a name in each language.
    if (id !== null && readId !== null) return id === readId ? 'same' : 'other'
  }
  return now === read[name] ? 'same' : 'other'
}
