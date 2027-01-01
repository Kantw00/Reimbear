import type { RegionalLocale } from '@reimbear/core'
import type { HotelPlace, Region } from './policyTypes.ts'

// The list of the hotels, as it is shown: in the order of the alphabet, and a region with one amount on one line.

export type PlaceRow = {
  key: string
  /** Null for a whole country. */
  city: string | null
  country: string
  amount: number
  /** One place, or every city of a region. */
  places: readonly HotelPlace[]
  region: Region | null
}

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

type Listing = {
  /** What somebody looks for. */
  wanted: string
  /** The cities that the search knows by another name: Genf is Geneva. */
  cityIds: readonly (number | null)[]
  countryOf: (code: string) => string
  regionOf: (region: Region) => string
  locale: RegionalLocale
}

/** The lines of the list. Whoever looks for a city finds it by itself, also when it is one of a region. */
export function rowsOf(
  places: readonly HotelPlace[],
  { wanted, cityIds, countryOf, regionOf, locale }: Listing,
): PlaceRow[] {
  const text = plain(wanted.trim())
  const names = new Map<string, string>()
  const nameOf = (code: string) => {
    const name = names.get(code) ?? countryOf(code)
    names.set(code, name)
    return name
  }
  const rows: PlaceRow[] = []
  const regions = new Map<string, HotelPlace[]>()
  for (const place of places) {
    const { id, city, country, cityId, amount, region = null } = place
    if (country === null) continue
    const isCity =
      text !== '' && city !== null && (plain(city).includes(text) || (cityId !== null && cityIds.includes(cityId)))
    const isOther =
      text === '' || [nameOf(country), ...(region ? [regionOf(region)] : [])].some((name) => plain(name).includes(text))
    if (!isCity && !isOther) continue
    if (region !== null && !isCity) {
      const key = `${region} ${amount}`
      regions.set(key, [...(regions.get(key) ?? []), place])
    } else rows.push({ key: id, city, country: nameOf(country), amount, places: [place], region: null })
  }
  for (const [key, cities] of regions) {
    const [first] = cities
    if (!first?.region || first.country === null) continue
    const line = { country: nameOf(first.country), amount: first.amount, places: cities }
    if (cities.length === 1) rows.push({ ...line, key: first.id, city: first.city, region: null })
    else rows.push({ ...line, key, city: regionOf(first.region), region: first.region })
  }
  const { compare } = new Intl.Collator(locale)
  return rows.sort((one, other) => compare(one.country, other.country) || compare(one.city ?? '', other.city ?? ''))
}

/** A place that is not any more as the page showed it. Its amount is the one of now, or null when it is gone. */
export type Overtaken = { name: string; amount: number | null }

/**
 * A line as it is now: somebody else can have changed it while its dialog was open. Of a region, the cities that still
 * have the amount that was shown stay together, and the others are only named.
 */
export function currentRow(row: PlaceRow, places: readonly HotelPlace[]): PlaceRow & { overtaken: Overtaken[] } {
  const byId = new Map(places.map((place) => [place.id, place]))
  const now = row.places.map((shown) => ({ shown, place: byId.get(shown.id) }))
  const there = now.flatMap(({ place }) => place ?? [])
  const same = there.filter(({ amount }) => amount === row.amount)
  const [first] = same.length > 0 ? same : there
  // A line that is gone as a whole is for the server to refuse.
  if (first === undefined) return { ...row, overtaken: [] }
  const overtaken = now.flatMap(({ shown, place }) =>
    place?.amount === first.amount ? [] : [{ name: shown.city ?? row.country, amount: place?.amount ?? null }],
  )
  return { ...row, amount: first.amount, places: there.filter(({ amount }) => amount === first.amount), overtaken }
}
