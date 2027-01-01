import type { ExpenseFacts, Meal, TravelsBy } from '@reimbear/core'
import type { ReadFacts } from '@reimbear/reading'

// What an expense says for the policy of the company, by the names that the server has for it.

/** These facts in the hands of a person. */
export type FormFacts = {
  meal: Meal | null
  /** `unclear` while something is typed that is no number of nights. */
  nights: number | null | 'unclear'
  /** A city from the list has its number. One that was typed has none. */
  city: string
  cityId: number | null
  travelsBy: TravelsBy | null
  fromCity: string
  fromCityId: number | null
  toCity: string
  toCityId: number | null
  bookedOn: string | null
  departsOn: string | null
}

/** The facts as long as nobody said them. */
export const NO_FACTS = {
  ...{ meal: null, nights: null, city: '', cityId: null, travelsBy: null },
  ...{ fromCity: '', fromCityId: null, toCity: '', toCityId: null, bookedOn: null, departsOn: null },
} as const satisfies FormFacts

/** Those of an expense as the server has it. */
export function factsOf(expense: Omit<ExpenseFacts, 'people' | 'distanceKm'>): FormFacts {
  const { meal, nights, city, cityId, travelsBy, fromCity, fromCityId, toCity, toCityId, bookedOn, departsOn } = expense
  return {
    ...{ meal, nights, city: city ?? '', cityId, travelsBy },
    ...{ fromCity: fromCity ?? '', fromCityId, toCity: toCity ?? '', toCityId, bookedOn, departsOn },
  }
}

/** The facts as fields of a form, in their order there: a city and its number are one. */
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
type CityField = (typeof CITIES)[number]
const isCityField = (name: FactField): name is CityField => (CITIES as readonly FactField[]).includes(name)
/** A city goes with its number: the server takes a name without one for a city that was typed. */
export const CITY_PAIRS = CITIES.map((name) => [name, `${name}Id`] as const)

/** The values that one field holds. */
export const keysOf = (name: FactField): readonly (keyof FormFacts)[] =>
  isCityField(name) ? [name, `${name}Id`] : [name]

/** What a reading puts in the place of a fact, which both the form and the server take. */
export type FactPatch = { [Name in keyof FormFacts]?: Exclude<FormFacts[Name], 'unclear'> }

/** What a fact that was read puts in the form. */
export function patchOf(name: FactField, facts: ReadFacts): FactPatch | null {
  if (!isCityField(name)) {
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
  if (isCityField(name)) {
    const [id, readId] = [form[`${name}Id`], read[`${name}Id`] ?? null]
    // One city has a name in each language.
    if (id !== null && readId !== null) return id === readId ? 'same' : 'other'
  }
  return now === read[name] ? 'same' : 'other'
}
