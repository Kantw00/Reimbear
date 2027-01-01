// Writes data/cities.tsv and data/regions.tsv from the files that GeoNames and OurAirports publish. It reads a folder where they are already,
// so it sends nothing. docs/development.md says how to get them.
//
//   pnpm --filter @reimbear/places make-cities <folder> <day of the download, YYYY-MM-DD>
import { createReadStream, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { straightLineKm } from '@reimbear/core'
import { plain, plainForms } from '../src/plain.ts'
import { type Airport, readAirports } from './airports.ts'
import { ABBREVIATIONS, AIRPORT_CITIES, CITY_CODES, NAMES, OTHER_NAMES, REGIONS } from './by-hand.ts'
import { isSameCity, namesakesIn, type Town } from './namesakes.ts'

const LANGUAGES = ['en', 'fr', 'de', 'it'] as const
type Language = (typeof LANGUAGES)[number]

/** Where every city of 15,000 people is kept: the European Union, the EEA, Switzerland and the United Kingdom. */
const NEAR = new Set(
  'AT BE BG CH CY CZ DE DK EE ES FI FR GB GR HR HU IE IS IT LI LT LU LV MT NL NO PL PT RO SE SI SK'.split(' '),
)
const NEAR_PEOPLE = 15_000
const PEOPLE = 100_000
/** Parts of a city, what is no more there, and settlements that are no towns: https://www.geonames.org/export/codes.html */
const NO_CITY = new Set(['PPLA5', 'PPLCH', 'PPLF', 'PPLH', 'PPLQ', 'PPLR', 'PPLW', 'PPLX', 'STLMT'])
/** How far an airport is from the city whose name it has, and from one that nothing names. */
const NAMED_KM = 130
const NEAR_KM = 25
/** From here on somebody has to look whether the airport is for that city. */
const FAR_KM = 45
/** The languages of a country under which its cities are also found, in the order of GeoNames. */
const LOCAL_LANGUAGES = 4
const MOST_LETTERS = 60
/** `Paris 08 Élysée` and `Seen (Kreis 3)` are parts of a city too, whatever GeoNames says that they are. */
const PART = /\d\d|\(Kreis/
/** `Distretto di Timaru` and `Rødovre Municipality` are the land around a city, and not its name. */
const AROUND = [
  /^(borough|communauté|comté|contea|distretto|district|kabupaten|london borough|municipio|préfecture|prefettura) /i,
  /^(province|provincia|provinz) /i,
  /( kommune| municipality| province|-distrikt)$/i,
]
/** Letters of a transcription, which none of the four languages has. */
const LONG_VOWEL = /[āēīōū]/i

type Named = {
  language: string
  name: string
  isPreferred: boolean
  isShort: boolean
  isSlang: boolean
  isOld: boolean
}
type Source = {
  id: string
  name: string
  lat: number
  lon: number
  kind: string
  country: string
  region: string
  district: string
  people: number
  names: Named[]
}
type Candidate = { source: Source; shown: Record<Language, string>; others: string[]; town: Town }
type Row = Candidate & { codes: string[] }

const [folder = '', day = ''] = process.argv.slice(2)
if (folder === '' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
  console.error('Usage: make-cities.ts <folder> <day of the download, YYYY-MM-DD>')
  process.exit(2)
}

const linesOf = (file: string) => readFileSync(join(folder, file), 'utf8').split(/\r?\n/)
const cellsOf = (file: string) =>
  linesOf(file)
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => line.split('\t'))

function readCities(): Map<string, Source> {
  const cities = new Map<string, Source>()
  for (const cells of cellsOf('cities500.txt')) {
    const [id = '', name = '', , , latitude, longitude, , kind = '', country = '', , region = '', district = ''] = cells
    if (NO_CITY.has(kind) || PART.test(name)) continue
    cities.set(id, {
      ...{ id, name, kind, country, region, district, names: [] },
      ...{ lat: Number(latitude), lon: Number(longitude), people: Number(cells[14]) },
    })
  }
  return cities
}

async function addNames(cities: Map<string, Source>): Promise<void> {
  for await (const line of createInterface({ input: createReadStream(join(folder, 'alternateNamesV2.txt')) })) {
    const [, id = '', language = '', name = '', preferred, short, slang, old, , until = ''] = line.split('\t')
    if (name.length > MOST_LETTERS || /[\d|(),;]/.test(name)) continue
    cities.get(id)?.names.push({
      ...{ language, name: name.trim(), isPreferred: preferred === '1', isShort: short === '1' },
      ...{ isSlang: slang === '1', isOld: old === '1' || until !== '' },
    })
  }
}

/** The name in a language, or null. The one that GeoNames prefers, but never `Zuerich` where `Zürich` is there too. */
function nameIn(language: Language, { names }: Source): string | null {
  const used = names.filter(
    (one) => one.language === language && !one.isSlang && !one.isOld && !AROUND.some((around) => around.test(one.name)),
  )
  const spelledOut = new Set(used.flatMap(({ name }) => plainForms(name).slice(1)))
  const rank = ({ name, isPreferred, isShort }: Named) =>
    (spelledOut.has(plain(name)) ? 0 : 4) + (isPreferred ? 2 : 0) + (isPreferred && isShort ? 1 : 0)
  const [best] = used.toSorted((one, other) => rank(other) - rank(one))
  return best?.name ?? null
}

/**
 * The names to show. Where GeoNames has none in a language, it is the name at home for a language of the country, or when
 * it is only written with other accents or shorter than in English, as `Davao` for `Davao City`. Else it is the English
 * one, since the name at home can be one that nobody abroad knows.
 */
function shownNames(source: Source, local: readonly string[]): Record<Language, string> {
  const english = nameIn('en', source) ?? source.name
  const isNear = `${plain(english)} `.startsWith(`${plain(source.name)} `)
  const nameFor = (language: Language) => {
    const name = nameIn(language, source) ?? (isNear || local.includes(language) ? source.name : english)
    return LONG_VOWEL.test(name) && plain(name) === plain(english) ? english : name
  }
  const names = { en: english, fr: nameFor('fr'), de: nameFor('de'), it: nameFor('it') }
  return { ...names, ...NAMES.find(({ city: [id] }) => id === source.id)?.names }
}

/** Every other name under which somebody looks for the city, without those that are found anyway. */
function otherNames(source: Source, shown: Record<Language, string>, local: readonly string[]): string[] {
  const found = new Set(LANGUAGES.flatMap((language) => plainForms(shown[language])))
  const wanted = [
    source.name,
    ...source.names
      .filter(({ language, isSlang, isOld }) => {
        const base = language.split('-')[0] ?? ''
        const isOurs = LANGUAGES.some((one) => one === base)
        return !isSlang && (isOurs || (local.includes(base) && !isOld))
      })
      .map(({ name }) => name),
    ...OTHER_NAMES.filter(({ city: [id] }) => id === source.id).flatMap(({ names }) => names),
  ]
  return wanted.filter((name) => {
    const forms = plainForms(name)
    if (forms.length === 0 || forms.every((form) => found.has(form))) return false
    for (const form of forms) found.add(form)
    return true
  })
}

/**
 * The city that an airport is for. OurAirports often names the village where it stands, and its own name the city, so
 * that the one with the most people is taken: Malpensa is Milan, and not Ferno. When that one is far away and has a
 * namesake beside the airport, it is the namesake: Ocean City in Maryland, and not the larger one in New Jersey. Without any name, it is the
 * largest city near.
 */
function cityOf(airport: Airport, byName: Map<string, Source[]>, cities: Map<string, Source>): Source | undefined {
  const within = (all: Iterable<Source>, km: number) =>
    [...all].filter((one) => Math.abs(one.lat - airport.lat) < 2 && straightLineKm(one, airport) <= km)
  const largest = (all: Source[]) => all.toSorted((one, other) => other.people - one.people)[0]
  const alike = airport.places.map((name) => byName.get(plain(name)) ?? [])
  const named = within(new Set(alike.flat()), NAMED_KM)
  const isAtHome = ({ country }: Source) => country === airport.country
  const best = largest(named.filter(isAtHome)) ?? largest(named)
  if (!best) return largest(within(cities.values(), NEAR_KM).filter(isAtHome))
  if (straightLineKm(best, airport) <= NEAR_KM) return best
  // Not one that has the name beside its own: Suleja near Abuja was called Abuja once.
  const namesakes = airport.places.flatMap((name, index) =>
    alike[index]?.includes(best) ? alike[index].filter((one) => plain(one.name) === plain(name)) : [],
  )
  return largest(within(namesakes, NEAR_KM).filter(isAtHome)) ?? best
}

function codesOf(cities: Map<string, Source>): Map<string, string[]> {
  const byName = new Map<string, Source[]>()
  for (const city of cities.values()) {
    for (const name of new Set([city.name, ...city.names.map((one) => one.name)].flatMap(plainForms))) {
      byName.set(name, [...(byName.get(name) ?? []), city])
    }
  }
  const codes = new Map<string, string[]>()
  const add = (id: string, code: string) => {
    codes.set(id, [...(codes.get(id) ?? []), code])
  }
  const without: string[] = []
  const far: string[] = []
  for (const airport of readAirports(readFileSync(join(folder, 'airports.csv'), 'utf8'))) {
    const byHand = AIRPORT_CITIES[airport.code]
    const city = byHand ? cities.get(byHand[0]) : cityOf(airport, byName, cities)
    if (!city) {
      without.push(`${airport.code} ${airport.country} ${airport.isLarge ? '!' : ''}${airport.name}`)
      continue
    }
    if (!byHand) add(city.id, airport.code)
    const km = straightLineKm(city, airport)
    if (km > FAR_KM) far.push(`${airport.code} ${airport.country} ${airport.name}: ${city.name}, ${km} km`)
  }
  for (const [code, [id]] of Object.entries(BY_HAND)) add(id, code)
  console.error(`${without.length} airports are near no city of the list. The large ones:`)
  console.error(without.filter((one) => one.includes('!')).join('\n'))
  console.error(`${far.length} airports are more than ${FAR_KM} km from their city:`)
  console.error(far.join('\n'))
  return codes
}

const BY_HAND = { ...AIRPORT_CITIES, ...CITY_CODES, ...ABBREVIATIONS }
const cities = readCities()
for (const [id, name] of [...Object.values(BY_HAND), ...[...NAMES, ...OTHER_NAMES].map(({ city }) => city)]) {
  if (cities.get(id)?.name !== name) throw new Error(`by-hand.ts says that ${id} is ${name}, and GeoNames does not`)
}
await addNames(cities)
const codes = codesOf(cities)
const languages = new Map(
  cellsOf('countryInfo.txt').map((cells) => [
    cells[0],
    [...new Set((cells[15] ?? '').split(',').map((one) => one.split('-')[0] ?? ''))].slice(0, LOCAL_LANGUAGES),
  ]),
)
const regions = new Map(
  [...cellsOf('admin1CodesASCII.txt'), ...cellsOf('admin2Codes.txt')].map(([code, name = '']) => [code, name]),
)

const all = new Map<string, Candidate>(
  [...cities.values()].map((source) => {
    const local = languages.get(source.country) ?? []
    const shown = shownNames(source, local)
    const others = otherNames(source, shown, local)
    const { id, country, region, people, lat, lon } = source
    const town = { id, country, region, people, lat, lon, shown: Object.values(shown) }
    return [id, { source, shown, others, town: { ...town, all: [...town.shown, ...others] } }]
  }),
)
const namesakes = namesakesIn([...all.values()].map(({ town }) => town))

const wanted = [...all.values()].filter(
  ({ source: { id, kind, country, people } }) =>
    kind === 'PPLC' || people >= (NEAR.has(country) ? NEAR_PEOPLE : PEOPLE) || codes.has(id),
)
const chosen = wanted.filter(
  ({ source, shown }) =>
    codes.has(source.id) ||
    !wanted.some(
      (other) =>
        other.source.people > source.people &&
        plain(other.shown.en) === plain(shown.en) &&
        isSameCity(other.source, source),
    ),
)
/** Redmond in Oregon has an airport. Who looks for Redmond can as well mean the larger one, in Washington. */
const larger = chosen.flatMap(({ town }) =>
  // Zero is a town that nobody has counted.
  town.people === 0
    ? []
    : namesakes.shown(town).filter(({ country, people }) => country === town.country && people > town.people),
)
const rows: Row[] = [...new Set([...chosen.map(({ source }) => source.id), ...larger.map(({ id }) => id)])]
  .flatMap((id) => all.get(id) ?? [])
  .map((one) => ({ ...one, codes: (codes.get(one.source.id) ?? []).toSorted() }))
  .toSorted(
    (one, other) =>
      (one.source.country < other.source.country ? -1 : one.source.country > other.source.country ? 1 : 0) ||
      Number(one.source.id) - Number(other.source.id),
  )
const listed = new Set(rows.map(({ source }) => source.id))

/** The cities of the list by the names that they are shown with. */
const alike = new Map<string, Row[]>()
const keysOf = ({ source, shown }: Row) =>
  new Set(LANGUAGES.map((language) => `${source.country} ${plain(shown[language])}`))
for (const row of rows) for (const key of keysOf(row)) alike.set(key, [...(alike.get(key) ?? []), row])

/** The region of a city, or its district, where its country has another one that would be shown with the same name. */
function regionOf(row: Row): string {
  const { country, region, district } = row.source
  const same = [
    ...[...keysOf(row)]
      .flatMap((key) => alike.get(key) ?? [])
      .filter((one) => one !== row)
      .map(({ town }) => town),
    ...namesakes.shown(row.town).filter((one) => one.country === country),
  ]
  if (same.length === 0) return ''
  const wide = regions.get(`${country}.${region}`) ?? ''
  const isInRegion = same.some((one) => one.region === region)
  return isInRegion ? (regions.get(`${country}.${region}.${district}`) ?? wide) : wide
}

const HEAD = `# The cities of the world for Reimbear. Made by scripts/make-cities.ts: do not edit it by hand.
#
# Cities, positions, people and names: GeoNames, https://www.geonames.org/, under the Creative Commons Attribution 4.0
# licence, https://creativecommons.org/licenses/by/4.0/. Changed for Reimbear: a part of the cities and of the names was
# chosen, some names were corrected, and positions were rounded. Files of ${day}:
#   https://download.geonames.org/export/dump/cities500.zip
#   https://download.geonames.org/export/dump/alternateNamesV2.zip
#   https://download.geonames.org/export/dump/countryInfo.txt
#   https://download.geonames.org/export/dump/admin1CodesASCII.txt
#   https://download.geonames.org/export/dump/admin2Codes.txt
# Codes of airports: OurAirports, https://ourairports.com/data/, in the public domain. File of ${day}:
#   https://davidmegginson.github.io/ourairports-data/airports.csv
#
# An empty name in French, German or Italian is the same as in English. The region is there where a country has two
# cities of the same name. The names that are shared belong to another town too that is not in the list, in the same
# country or in another one, with at least a tenth of the people.`
const REGIONS_HEAD = `# The cities of cities.tsv in the regions that official-nights-2026.tsv names. Made by scripts/make-cities.ts, from the
# same files of GeoNames and under the same licence: see cities.tsv. Do not edit it by hand.`
const COLUMNS = [
  'id',
  'country',
  'latitude',
  'longitude',
  'people',
  ...LANGUAGES,
  'others',
  'codes',
  'region',
  'shared',
  'abroad',
]

const text = [
  HEAD,
  COLUMNS.join('\t'),
  ...rows.map((row) => {
    const { source, shown, others, codes, town } = row
    const shared = namesakes.names(town, (one) => one.country === town.country && !listed.has(one.id))
    const abroad = namesakes.names(town, (one) => one.country !== town.country && !listed.has(one.id))
    return [
      ...[source.id, source.country, source.lat.toFixed(2), source.lon.toFixed(2), source.people],
      ...LANGUAGES.map((language) => (language !== 'en' && shown[language] === shown.en ? '' : shown[language])),
      ...[others.join('|'), codes.join(' '), regionOf(row), shared.join('|'), abroad.join('|')],
    ].join('\t')
  }),
  '',
].join('\n')
writeFileSync(join(import.meta.dirname, '../data/cities.tsv'), text)

const regionRows = Object.entries(REGIONS).map(([name, { country, regions = [], districts = [] }]) => {
  const inside = rows.filter(
    ({ source }) =>
      source.country === country && (regions.includes(source.region) || districts.includes(source.district)),
  )
  return [name, inside.map(({ source }) => source.id).join(' ')].join('\t')
})
const regionsText = [REGIONS_HEAD, 'region\tcities', ...regionRows, ''].join('\n')
writeFileSync(join(import.meta.dirname, '../data/regions.tsv'), regionsText)
console.error(`${rows.length} cities, ${Buffer.byteLength(text)} bytes`)
