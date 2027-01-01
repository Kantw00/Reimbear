import { readFileSync } from 'node:fs'
import { allCities, rowsOf } from './cities.ts'
import { mainCountryOf, TERRITORIES } from './territories.ts'

/** Where official amounts come from, as a page names it. */
export type AmountSource = {
  /** Who publishes them, in its own language. */
  publisher: string
  title: string
  reference: string | null
  /** The day of the document, and the first day for which its amounts count, null when it does not say. */
  date: string
  validFrom: string | null
  url: string
}

export const OFFICIAL_NIGHTS_SOURCE: AmountSource & { reference: string } = {
  publisher: 'Bundesministerium der Finanzen',
  title:
    'Steuerliche Behandlung von Reisekosten und Reisekostenvergütungen bei betrieblich und beruflich veranlassten Auslandsreisen ab 1. Januar 2026',
  reference: 'IV C 5 - S 2353/00094/007/012',
  date: '2025-12-05',
  validFrom: '2026-01-01',
  // A copy: the one of the ministry changes its address.
  url: 'https://www.ihk-muenchen.de/ihk/documents/Recht-Steuern/Steuerrecht/Einkommensteuer/2025-12-05-steuerliche-behandlung-reisekosten-2026.pdf',
}

/** A part of a country that the letter names instead of a city, and that stands for the cities in it. */
export type OfficialRegion = 'paris-region' | 'canary-islands'
const REGIONS: readonly OfficialRegion[] = ['paris-region', 'canary-islands']

/** A row of the letter. The amounts are in cents of the euro. */
export type OfficialRow = {
  /** `HK` for Hong Kong, which the letter names under China. */
  country: string
  /** The words of the letter: the country, and the city, the region or `im Übrigen`. */
  written: string
  place: string | null
  /** The city that the row names. New Delhi is two in the list of cities: the capital, and Delhi around it. */
  cityIds: readonly number[]
  /** The region that the row names, alone or beside a city, with the other cities of the list in it. */
  region: { name: OfficialRegion; cityIds: readonly number[] } | null
  night: number
  /** Meals for a day of 24 hours. */
  day: number
}

/** An amount for a night as a company can take it over: for one city, or for a country where `cityId` is null. */
export type OfficialNight = {
  country: string
  cityId: number | null
  night: number
  /** Why a city has this amount although the letter does not name it: it lies in this region. */
  region: OfficialRegion | null
}

/**
 * What the letter says below its list: these amounts also count in the countries for which the same embassy cares.
 * They are no rows of it.
 */
const ALSO_FOR: Record<string, readonly string[]> = {
  PH: ['FM'],
  TT: ['AG', 'DM', 'GD', 'GY', 'KN', 'LC', 'SR', 'VC'],
}

const read = (file: string) => rowsOf(readFileSync(new URL(`../data/${file}`, import.meta.url), 'utf8'))
const isRegion = (text: string): text is OfficialRegion => REGIONS.some((region) => region === text)

let rows: readonly OfficialRow[] | undefined

/** The list as the letter has it, in its order: 214 rows. */
export function officialRows(): readonly OfficialRow[] {
  if (rows) return rows
  const citiesIn = new Map(read('regions.tsv').map(([region, ids = '']) => [region, ids.split(' ').map(Number)]))
  rows = read('official-nights-2026.tsv').map((cells) => {
    const [country = '', written = '', place = '', cities = '', night, day] = cells
    const parts = cities === '' ? [] : cities.split(' ')
    const name = parts.find(isRegion)
    return {
      ...{ country, written, place: place || null },
      cityIds: parts.filter((part) => !isRegion(part)).map(Number),
      region: name === undefined ? null : { name, cityIds: citiesIn.get(name) ?? [] },
      ...{ night: Number(night) * 100, day: Number(day) * 100 },
    }
  })
  return rows
}

/** The row for a whole country, or for the rest of it, without the cities that the letter names. */
export function countryRow(country: string): OfficialRow | null {
  const named = Object.entries(ALSO_FOR).find(([, others]) => others.includes(country))?.[0] ?? country
  return officialRows().find((row) => row.country === named && row.cityIds.length === 0 && row.region === null) ?? null
}

/**
 * Every amount for a night, each country and each city once: first the country, then its cities. A territory that the
 * letter does not name has the amount of its mother country, as the letter says, and not the one of a city there. Those
 * where nobody lives are left out: they have no city in the list.
 */
export function officialNights(): OfficialNight[] {
  const inhabited = new Set([...allCities().values()].map(({ country }) => country))
  const countries = new Set([
    ...officialRows().map(({ country }) => country),
    ...Object.values(ALSO_FOR).flat(),
    ...TERRITORIES.filter((territory) => inhabited.has(territory)),
  ])
  return [...countries].sort().flatMap((country) => {
    const whole = countryRow(country) ?? countryRow(mainCountryOf(country))
    const cities = officialRows()
      .filter((row) => row.country === country)
      .flatMap(({ cityIds, region, night }) => [
        ...cityIds.map((cityId) => ({ country, cityId, night, region: null })),
        ...(region?.cityIds ?? []).map((cityId) => ({ country, cityId, night, region: region?.name ?? null })),
      ])
    return whole ? [{ country, cityId: null, night: whole.night, region: null }, ...cities] : cities
  })
}
