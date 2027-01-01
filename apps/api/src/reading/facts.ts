import { isAnyCountry, type Meal, plainMerchant, policySubjectOf, type TravelsBy } from '@reimbear/core'
import { type City, cityByCode, cityByName, inLanguage, type Language } from '@reimbear/places'
import type { KeptReading, ReadCity, ReadFact, ReadFacts, ReadPlace, ReceiptFields } from '@reimbear/reading'
import { parseName } from '../auth/names.ts'

// What a receipt tells of the facts that a policy asks for. Each is a proposal, which the person can change.

/** The names of these facts, which are those of an expense. */
export type FactName = keyof ReadFacts

type Context = {
  /** The kind of the category that is proposed. Null without one, or for one that stands for nothing. */
  categoryKind: string | null
  /** That of the person, for the names of the cities. */
  language: Language
  /** The day that it is for the company. No expense can have been booked later. */
  today: string
}

/** The fields of a reading as they are kept: the facts in place of what they were made of. */
export function withFacts(
  { time, stay, journey, ...fields }: ReceiptFields,
  { categoryKind, language, today }: Context,
): KeptReading {
  const subject = policySubjectOf(categoryKind)
  const country = fields.country.value
  const meal = subject === 'meal' && time !== undefined ? mealAt(time) : null
  const city = subject !== null && stay?.city ? cityOfStay(stay.city, country, language) : null
  const facts: ReadFacts = {
    ...known('meal', meal, true),
    ...known('city', city, stay?.certain),
    ...known('nights', subject === 'hotel' ? stay?.nights : null, stay?.certain),
  }
  if (journey === undefined) return { ...fields, facts }

  const { by, from, to, departsOn, bookedOn } = journey
  const ends = [from, to].map((place) => place && cityOfJourney(place, by, country, language))
  // Only the list knows that `Tokyo, JP` and `NRT` are one city, and that nobody flies from it to itself.
  const certain = journey.certain && !isOneCity(ends[0], ends[1])
  return {
    ...fields,
    facts: {
      ...facts,
      ...known('travelsBy', by, certain),
      ...known('fromCity', ends[0], certain),
      ...known('toCity', ends[1], certain),
      // An expense that says so could not be saved.
      ...known('bookedOn', bookedOn !== null && bookedOn > today ? null : bookedOn, certain),
      ...known('departsOn', departsOn, certain),
    },
  }
}

/** A fact under its name, or nothing when it was not read. */
function known<Name extends FactName, Value>(name: Name, value: Value | null | undefined, certain = false) {
  return (value == null ? {} : { [name]: { value, certain } }) as { [Key in Name]?: ReadFact<Value> }
}

/**
 * Which meal is paid for at this time, `HH:MM`. Between two meals nobody can tell, and a bill of the night is of the
 * evening before, or has no time but midnight.
 */
export function mealAt(time: string): Meal | null {
  if (time >= '04:00' && time <= '10:30') return 'breakfast'
  if (time >= '11:30' && time <= '14:30') return 'lunch'
  return time >= '18:00' ? 'dinner' : null
}

/** Without a country beside it, the city is in that of the purchase. */
function cityOfStay({ name, country }: ReadPlace, ofPurchase: string | null, language: Language): ReadCity | null {
  const there = country ?? ofPurchase
  return asRead({ name, country: there }, cityByName(name, there), language)
}

/** A journey can go anywhere, so the country of the seller says something only of a train. */
function cityOfJourney(
  { name, country }: ReadPlace,
  by: TravelsBy,
  ofPurchase: string | null,
  language: Language,
): ReadCity | null {
  const coded = /^[A-Z]{3}$/.test(name) ? cityByCode(name) : null
  const found =
    coded ?? cityByName(name, country) ?? (country === null && by === 'train' ? cityByName(name, ofPurchase) : null)
  return asRead({ name, country }, found, language)
}

/** Two names that the list does not tell apart are one city too, unless they were read for two countries. */
function isOneCity(one: ReadCity | null | undefined, other: ReadCity | null | undefined): boolean {
  if (!one || !other) return false
  if (one.id !== null && other.id !== null) return one.id === other.id
  const isElsewhere = one.country !== undefined && other.country !== undefined && one.country !== other.country
  return !isElsewhere && plainMerchant(one.name) === plainMerchant(other.name)
}

/**
 * What the list does not know, or knows twice, stays as it was read: whoever checks it can choose. The country that it
 * was read for stays beside it.
 */
function asRead({ name: text, country }: ReadPlace, city: City | null, language: Language): ReadCity | null {
  if (city !== null) return { name: inLanguage(city, language).name, id: city.id }
  // A name that nobody could type would keep the whole expense from being saved.
  const name = parseName(text)
  return name === null ? null : { name, id: null, ...(isAnyCountry(country) && { country }) }
}
