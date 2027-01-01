import { type ExpenseFacts, type PolicyPlace, plainMerchant, todayIn } from '@reimbear/core'
import { type City, cityById, cityByName, distanceKm } from '@reimbear/places'
import type { KeptReading, ReadCity } from '@reimbear/reading'
import { ApiError } from '../errors.ts'
import { nameWithin } from '../mileage/texts.ts'
import type { AccountingSettings, FullExpense } from '../reports/shapes.ts'

// What an expense says of itself for the policy of the company.

/** What its owner can send of it. Null takes it away, and what is left out stays. The server measures the distance. */
export type FactsInput = { [Fact in Exclude<keyof ExpenseFacts, 'distanceKm'>]?: ExpenseFacts[Fact] }

const CITY_LENGTH = 100

type NamedCity = { name: string | null; id: number | null }

/** The facts of a purchase with these parts, all of them checked. `was` are those that it has: none, for a new one. */
export function factsWith(
  { timeZone }: Pick<AccountingSettings, 'timeZone'>,
  input: FactsInput,
  was: ExpenseFacts,
): ExpenseFacts {
  const { meal, people, nights, travelsBy, bookedOn, departsOn } = { ...was, ...withoutUndefined(input) }
  // A departure can be to come, and a booking cannot.
  if (bookedOn !== null && bookedOn !== was.bookedOn && bookedOn > todayIn(timeZone, new Date())) {
    throw new ApiError(422, 'DATE_IN_FUTURE')
  }
  const place = cityWith(input.city, input.cityId, { name: was.city, id: was.cityId })
  const [cameFrom, wentTo] = [
    { name: was.fromCity, id: was.fromCityId },
    { name: was.toCity, id: was.toCityId },
  ]
  const from = cityWith(input.fromCity, input.fromCityId, cameFrom)
  const to = cityWith(input.toCity, input.toCityId, wentTo)
  const isSameWay = isSame(from, cameFrom) && isSame(to, wentTo)
  return {
    ...{ meal, people, nights, travelsBy, bookedOn, departsOn },
    ...{ city: place.name, cityId: place.id },
    ...{ fromCity: from.name, fromCityId: from.id, toCity: to.name, toCityId: to.id },
    distanceKm: isSameWay ? was.distanceKm : distanceBetween(from, to),
  }
}

/** What is left out of a request stays as it was. */
const withoutUndefined = (input: FactsInput) =>
  Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)) as FactsInput

const isSame = (one: NamedCity, other: NamedCity) => one.name === other.name && one.id === other.id

/** A number belongs to the name that it came with: another name without a number is a city that was typed. */
function cityWith(name: string | null | undefined, id: number | null | undefined, before: NamedCity): NamedCity {
  const sent = {
    name: typeof name === 'string' ? nameWithin(name, CITY_LENGTH) : name === undefined ? before.name : name,
    id: id === undefined ? before.id : id,
  }
  const city = id === undefined && sent.name !== before.name ? { ...sent, id: null } : sent
  if (city.id === null || isSame(city, before)) return city
  if (city.name === null) throw new ApiError(400, 'INVALID_REQUEST')
  // Whoever approves reads the name, and the amount goes by the number.
  const listed = cityById(city.id)
  if (!listed || !isCalled(listed, city.name)) throw new ApiError(422, 'UNKNOWN_CITY')
  return city
}

const isCalled = ({ names }: City, name: string) =>
  Object.values(names).some((its) => its === name || plainMerchant(its) === plainMerchant(name))

/** Whether a name that leaves open which city it is can be this one: `Frankfurt` can be `Frankfurt am Main`. */
export function canMean(name: string, cityNames: readonly string[]): boolean {
  const wanted = plainMerchant(name)
  return wanted !== '' && cityNames.some((its) => `${plainMerchant(its)} `.startsWith(`${wanted} `))
}

function distanceBetween(from: NamedCity, to: NamedCity): number | null {
  const [start, end] = [cityOf(from), cityOf(to)]
  return start && end ? distanceKm(start, end) : null
}

/**
 * The city of the list that is meant, or null. One that was typed is looked for by its name, in the country or, without
 * one, in the whole world.
 */
export function cityOf({ name, id }: NamedCity, country: string | null = null): City | null {
  if (id !== null) return cityById(id)
  return name === null ? null : cityByName(name, country)
}

/**
 * Where somebody slept or ate. `city` is null where the list does not know it, or cannot tell which one is meant. Then
 * `alsoPossible` are the places in another country that can be meant as well.
 */
export type Place = { country: string | null; city: City | null; alsoPossible: PolicyPlace[] }

/**
 * The place that the amounts of the policy go by: that of the city which was chosen. A name without a number is the city
 * that was read on the receipt as long as it is that name, and else the one of that name in the country of the purchase.
 * The seller can be in another country than the hotel, and a form fills in a city such as `Frankfurt` by its name alone.
 */
export function placeOf({ row, reading }: Pick<FullExpense, 'row' | 'reading'>): Place {
  const typed = { name: row.city, id: row.cityId }
  const read = typed.id === null && typed.name !== null ? readAs(typed.name, reading) : null
  const inPurchase = cityOf(typed, row.country)
  if (read?.id === null && read.country !== undefined) {
    const asRead = { country: read.country, city: typed.name, cityId: null }
    // It can have been read as that of the purchase. Whoever corrects that one has corrected both if the list has the
    // city there, and else nobody knows whether the hotel was meant too.
    const isCorrected = row.country !== null && read.country === reading?.country.value && read.country !== row.country
    if (!isCorrected) return { country: read.country, city: null, alsoPossible: [] }
    if (inPurchase === null) return { country: row.country, city: null, alsoPossible: [asRead] }
  }
  const city = inPurchase ?? (read && read.id !== null ? cityById(read.id) : null)
  // "Zurich" that was paid for in the Netherlands: the agency is there, or there is a village of that name. The list has
  // no such village, so nobody could choose it: both are looked at.
  const abroad = city === null ? cityOf(typed) : null
  return {
    ...{ country: city?.country ?? row.country, city },
    alsoPossible: abroad ? [{ country: abroad.country, city: typed.name, cityId: abroad.id }] : [],
  }
}

/** The city that was read on the receipt, if it has this name. */
function readAs(name: string, reading: KeptReading | null): ReadCity | null {
  const read = reading?.facts?.city?.value
  return read && plainMerchant(read.name) === plainMerchant(name) ? read : null
}
