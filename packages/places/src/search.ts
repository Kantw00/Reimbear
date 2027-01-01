import {
  allCities,
  type City,
  inLanguage,
  LANGUAGES,
  type Language,
  type ListedCity,
  type NamedCity,
  withoutSearch,
} from './cities.ts'
import { plain, plainForms } from './plain.ts'
import { mainCountryOf } from './territories.ts'

const MOST_FOUND = 20
const USUAL_FOUND = 8

/** What a text can be the beginning of: a name, or its end from one of its words on. */
type Entry = { text: string; city: ListedCity; isWhole: boolean }
type Index = {
  /** Sorted by their text, so that all with the same beginning stand together. */
  entries: Entry[]
  byName: Map<string, Set<ListedCity>>
  byCode: Map<string, ListedCity>
}

let index: Index | undefined

const namesOf = ({ names, others }: ListedCity) => [...LANGUAGES.map((language) => names[language]), ...others]

/** `Poá` is a name, and `POA` can be the code of Porto Alegre. */
const NO_ACCENTS = /^[a-z. ]+$/i

/** `N.Y.` and `ny` are the code `NY`. */
const codeIn = (text: string) => plain(text).replaceAll(' ', '').toUpperCase()

function readIndex(): Index {
  if (index) return index
  const entries: Entry[] = []
  const byName: Index['byName'] = new Map()
  const byCode: Index['byCode'] = new Map()
  for (const city of allCities().values()) {
    for (const code of city.codes) byCode.set(code, city)
    const added = new Set<string>()
    for (const name of new Set(namesOf(city).flatMap(plainForms))) {
      byName.set(name, (byName.get(name) ?? new Set()).add(city))
      for (let start = 0; start >= 0; start = after(name, start)) {
        const text = name.slice(start)
        if (start > 0 && added.has(text)) continue
        added.add(text)
        entries.push({ text, city, isWhole: start === 0 })
      }
    }
  }
  entries.sort((one, other) => (one.text < other.text ? -1 : one.text > other.text ? 1 : 0))
  index = { entries, byName, byCode }
  return index
}

/** Where the next word of a name starts, or -1. */
const after = (name: string, start: number) => name.indexOf(' ', start) + 1 || -1

/** The first entry that does not come before the text. */
function firstFrom(entries: readonly Entry[], text: string): number {
  let low = 0
  let high = entries.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if ((entries[middle]?.text ?? '') < text) low = middle + 1
    else high = middle
  }
  return low
}

/**
 * The cities that a text can mean, the best first: those that have it as a name or a code, then the ones with the most
 * people. It is compared with the beginning of each word of each name, in every language and without accents, and with
 * whole codes of airports.
 */
export function searchCities(text: string, language: Language, limit = USUAL_FOUND): NamedCity[] {
  if (!Number.isInteger(limit) || limit < 1 || limit > MOST_FOUND) {
    throw new RangeError(`The limit must be a whole number from 1 to ${MOST_FOUND}`)
  }
  const wanted = plain(text)
  if (wanted === '') return []
  const { entries, byCode } = readIndex()
  /** Each city with how well it fits: 2 for the whole name, 1 for its code, 0 for a beginning. */
  const found = new Map<ListedCity, number>()
  const coded = byCode.get(codeIn(text))
  if (coded) found.set(coded, 1)
  for (let at = firstFrom(entries, wanted); entries[at]?.text.startsWith(wanted); at++) {
    const entry = entries[at] as Entry
    const fit = entry.isWhole && entry.text === wanted ? 2 : 0
    if (fit >= (found.get(entry.city) ?? 0)) found.set(entry.city, fit)
  }
  return [...found]
    .sort(([one, fit], [other, otherFit]) => otherFit - fit || other.people - one.people || one.id - other.id)
    .slice(0, limit)
    .map(([city]) => inLanguage(city, language))
}

/**
 * The city that a name on a receipt means, or null when there is none or several: two in the list, one in the list and
 * another town of some size that is not in it, or one with this name and another one with this code. Without a country,
 * the name has to be the only one in the world. For what is surely a code, there is `cityByCode`.
 * A receipt from Réunion can say France, so the parts of a country overseas count too, but
 * for a place with fewer people than the one of the same name in the country itself.
 */
export function cityByName(name: string, country: string | null): City | null {
  const { byName, byCode } = readIndex()
  const wanted = plain(name)
  const isThere = (city: ListedCity) =>
    country === null || [city.country, mainCountryOf(city.country)].includes(country)
  const same = [...(byName.get(wanted) ?? [])].filter(isThere)
  const largestAtHome = Math.max(...same.map((city) => (city.country === country ? city.people : -1)))
  const possible = same.filter((city) => city.country === country || city.people > largestAtHome)
  // `Münster` is not `Munster` when the receipt has the accent.
  const isWritten = (its: string) => its.normalize('NFC').toLowerCase() === name.normalize('NFC').trim().toLowerCase()
  const spelledSo = possible.filter((one) => namesOf(one).some(isWritten))
  const [city, ...others] = spelledSo.length === 1 ? spelledSo : possible
  const its = NO_ACCENTS.test(name) ? byCode.get(codeIn(name)) : undefined
  const coded = its && isThere(its) ? its : undefined
  if (!city) return coded ? withoutSearch(coded) : null
  const isShared = [...city.shared, ...(country === null ? city.sharedAbroad : [])].some((its) =>
    spelledSo.length === 1 ? isWritten(its) : plainForms(its).includes(wanted),
  )
  const isAnotherCode = coded !== undefined && coded !== city
  return others.length > 0 || isShared || isAnotherCode ? null : withoutSearch(city)
}

/**
 * The city that a code of three letters on a flight ticket is for, or null when the list has no such code. `CAI` is
 * Cairo here, while it is also a name of Cádiz.
 */
export function cityByCode(code: string): City | null {
  const city = /^[A-Z]{3}$/i.test(code.trim()) ? readIndex().byCode.get(codeIn(code)) : undefined
  return city ? withoutSearch(city) : null
}
