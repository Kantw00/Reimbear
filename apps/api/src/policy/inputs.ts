import { isAnyCountry, type PolicyPlace, plainMerchant } from '@reimbear/core'
import { parseName } from '../auth/names.ts'
import { ApiError } from '../errors.ts'
import { MAX_AMOUNT } from '../settings/schemas.ts'

/** As the database takes it. A name grows when it is written to be compared, and none of a city comes near. */
const KEY_LENGTH = 400
const CITY_LENGTH = 100

/** Refuses with 422 when there is something to name: `what` says which of the values that were sent are meant. */
export function refuseAny(code: string, what: Iterable<string>): void {
  const named = [...new Set(what)]
  if (named.length > 0) throw new ApiError(422, code, { what: named })
}

export function requireCountries(countries: Iterable<string | null>): void {
  refuseAny(
    'UNKNOWN_COUNTRY',
    [...countries].filter((code) => code !== null && !isAnyCountry(code)).map((code) => code ?? ''),
  )
}

export type ReadPlace = PolicyPlace & { cityKey: string | null }

/** Reads a place whose country is known. The name of a city is kept as it is shown, and beside it as it is compared. */
export function readPlace(place: PolicyPlace): ReadPlace {
  const read = placeFrom(place)
  if (read === null) throw new ApiError(400, 'INVALID_REQUEST')
  return read
}

/** The same for many places at once: the answer names those that cannot be read. */
export function readPlaces(places: readonly PolicyPlace[]): ReadPlace[] {
  const read = places.map((place) => ({ place, read: placeFrom(place) }))
  refuseAny(
    'PLACE_INVALID',
    read.flatMap(({ place, read }) => (read === null ? [nameOf(place)] : [])),
  )
  return read.flatMap(({ read }) => read ?? [])
}

function placeFrom({ country, city, cityId }: PolicyPlace): ReadPlace | null {
  if (city === null) return cityId === null ? { country, city, cityId, cityKey: null } : null
  const name = parseName(city)
  if (country === null || name === null || [...name].length > CITY_LENGTH) return null
  const cityKey = plainMerchant(name)
  if (cityKey === '' || [...cityKey].length > KEY_LENGTH) return null
  return { country, city: name, cityId, cityKey }
}

/** Whether a place has a country that is known and a name that can be compared, if it has one. */
export const canBeRead = (place: PolicyPlace): boolean => placeFrom(place) !== null

/** How a refusal names a place: by its city as it was sent, else by its country. */
export function nameOf({ city, country }: Pick<PolicyPlace, 'city' | 'country'>): string {
  const name = [...(city?.trim() ?? '')].slice(0, CITY_LENGTH).join('')
  return name || country || 'everywhere'
}

/** Whether a number is an amount that can be stored: whole, in the smallest unit of the currency. */
export const isAmount = (value: number): boolean => Number.isInteger(value) && value >= 0 && value <= MAX_AMOUNT
