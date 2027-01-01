import { readFileSync } from 'node:fs'
import { type Position, straightLineKm } from '@reimbear/core'

/** The languages that places are named in. */
export const LANGUAGES = ['en', 'fr', 'de', 'it'] as const
export type Language = (typeof LANGUAGES)[number]

/** `lat` and `lon` are in degrees, rounded to a hundredth, which is about a kilometre. */
export type City = Position & {
  /** The number that GeoNames gives it, which stays the same when the list is made again. */
  id: number
  /** The code of ISO 3166-1, and `XK` for Kosovo. Overseas regions have their own, such as `RE` for Réunion. */
  country: string
  /** Zero when nobody has counted them. */
  people: number
  names: Record<Language, string>
  /** In English, and only where the country has another city of the same name. */
  region: string | null
}

/** A city with its other names and its codes, by which it is looked for and which are not shown. */
export type ListedCity = City & {
  others: string[]
  codes: string[]
  /** Names of towns that are not in the list, and that are found with one of its own: in its country, or abroad. */
  shared: string[]
  sharedAbroad: string[]
}

/** A city as one language names it: what a list of proposals shows. */
export type NamedCity = Omit<City, 'names'> & { name: string }

const FILE = new URL('../data/cities.tsv', import.meta.url)

let list: Map<number, ListedCity> | undefined

/** Every city by its identifier. The file is read once, when the first one is asked for. */
export function allCities(): ReadonlyMap<number, ListedCity> {
  list ??= new Map(
    rowsOf(readFileSync(FILE, 'utf8'))
      .map((cells) => cityOf(cells))
      .map((city) => [city.id, city]),
  )
  return list
}

/** The rows of a file of this package, without the notes above them and the names of the columns. */
export function rowsOf(text: string): string[][] {
  const [, ...rows] = text.split('\n').filter((line) => line !== '' && !line.startsWith('#'))
  return rows.map((row) => row.split('\t'))
}

function cityOf(cells: string[]): ListedCity {
  const [id, country = '', latitude, longitude, people, en = '', fr, de, it, ...search] = cells
  const [others, codes, region, shared, abroad] = search
  return {
    ...{ id: Number(id), country, lat: Number(latitude), lon: Number(longitude), people: Number(people) },
    names: { en, fr: fr || en, de: de || en, it: it || en },
    region: region || null,
    others: others ? others.split('|') : [],
    codes: codes ? codes.split(' ') : [],
    shared: shared ? shared.split('|') : [],
    sharedAbroad: abroad ? abroad.split('|') : [],
  }
}

/** The city with this identifier, or null when the list has none: it can be from a newer or an older list. */
export function cityById(id: number): City | null {
  const city = allCities().get(id)
  return city ? withoutSearch(city) : null
}

export function withoutSearch({ id, country, lat, lon, people, names, region }: ListedCity): City {
  return { id, country, lat, lon, people, names, region }
}

export function inLanguage({ id, country, lat, lon, people, region, names }: City, language: Language): NamedCity {
  return { id, name: names[language], region, country, lat, lon, people }
}

/** The distance between two places in a straight line, in whole kilometres. */
export const distanceKm = (from: Position, to: Position): number => straightLineKm(from, to)
