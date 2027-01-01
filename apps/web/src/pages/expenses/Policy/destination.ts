/** Where somebody wants to go: a city by its number, a country, a town that only the company knows, or anywhere else. */
export type Destination = { city: number } | { country: string; town?: string } | 'elsewhere'

/** As the API is asked about it. */
export const queryOf = (destination: Destination) => (destination === 'elsewhere' ? {} : destination)

/** As the address of the page keeps it, so that a slip can be sent to somebody. */
export const searchOf = (destination: Destination): Record<string, string> =>
  destination === 'elsewhere'
    ? { elsewhere: '1' }
    : Object.fromEntries(Object.entries(destination).map(([name, value]) => [name, String(value)]))

/** What an address says, or null when it names no place. */
export function destinationIn(search: URLSearchParams): Destination | null {
  const [city, country, town] = [search.get('city'), search.get('country'), search.get('town')]
  if (city !== null && /^[1-9]\d{0,9}$/.test(city)) return { city: Number(city) }
  if (country !== null && /^[A-Z]{2}$/.test(country)) return { country, ...(town && { town: town.slice(0, 100) }) }
  return search.has('elsewhere') ? 'elsewhere' : null
}

/** The place of a proposal or of a key of the till. */
export function destinationOf(place: { country: string; city: string | null; cityId: number | null }): Destination {
  if (place.cityId !== null) return { city: place.cityId }
  return { country: place.country, ...(place.city !== null && { town: place.city }) }
}

/** The same for the same place, to compare and to name it. */
export const keyOf = (destination: Destination | null): string =>
  destination === null ? '' : new URLSearchParams(searchOf(destination)).toString()
