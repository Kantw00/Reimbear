import {
  ANY_COUNTRY_CODES,
  amountFor,
  type Policy,
  type PolicyPlace,
  type Position,
  plainMerchant,
  straightLineKm,
} from '@reimbear/core'
import {
  type City,
  cityById,
  cityByName,
  inLanguage,
  LANGUAGES,
  type Language,
  type NamedCity,
  searchCities,
} from '@reimbear/places'

// The places that somebody can go to: every city of the list, every country, and the towns that the company wrote.

/** As many as a list shows at once, on the page and in the search. */
export const MOST_FOUND = 8
/** So many countries that only begin like the text have their place, or large cities would leave no room for them. */
const COUNTRIES_KEPT = 2

/** A place with its names in one language. A whole country has no city. */
export type NamedPlace = PolicyPlace & { country: string; region: string | null; countryName: string }

/** The city of a place, also of one that was typed, as far as its name leaves no doubt. */
export function cityOf({ country, city, cityId }: PolicyPlace): City | null {
  if (cityId !== null) return cityById(cityId)
  return city === null ? null : cityByName(city, country)
}

/** A place in a language. A town that is in no list keeps the name that was typed. */
export function named(place: PolicyPlace & { country: string }, language: Language): NamedPlace {
  const countryName = nameOfCountry(place.country, language)
  const city = cityOf(place)
  if (city === null) return { ...place, region: null, countryName }
  const { id: cityId, name, region, country } = inLanguage(city, language)
  return { country, city: name, cityId, region, countryName: nameOfCountry(country, language) }
}

/**
 * The name of a stored city in a language. One without a number, or that the list of cities does not have any more,
 * keeps the name that it got.
 */
export const cityNamed = ({ city, cityId }: PolicyPlace, language: Language): string | null =>
  (cityId === null ? null : cityById(cityId)?.names[language]) ?? city

function nameOfCountry(country: string, language: Language): string {
  return new Intl.DisplayNames(language, { type: 'region' }).of(country) ?? country
}

/**
 * What a text can mean, the best first: a city or a country that is called so, then what only begins like it. Of those,
 * the places of the company come first, and then what begins like the text in the language of the person.
 */
export function searchPlaces(text: string, language: Language, policy: Policy | null): NamedPlace[] {
  const wanted = plainMerchant(text)
  if (wanted === '') return []
  const begins = (name: string) => ` ${plainMerchant(name)}`.includes(` ${wanted}`)
  const nights = nightsOf(policy)
  const ownCities = nights
    .flatMap((place) => (place.cityId === null ? [] : (cityById(place.cityId) ?? [])))
    .filter(({ names }) => LANGUAGES.some((each) => begins(names[each])))
    .map((city) => inLanguage(city, language))
  const isOwn = ({ id }: NamedCity) => ownCities.some((own) => own.id === id)
  const ownCountries = new Set(nights.flatMap(({ country, city }) => (city === null ? [country] : [])))
  const rankOf = (isNamed: boolean, name: string) => Number(isNamed) * 2 + Number(begins(name))

  // The list of cities does not know a town that only the company has written.
  const towns = nights.filter(({ city, cityId }) => city !== null && cityId === null && begins(city))
  const [called, others] = halves(
    ANY_COUNTRY_CODES.map((country) => ({ country, name: nameOfCountry(country, language) })).filter(({ country }) =>
      namesOfCountry(country).some(begins),
    ),
    ({ country }) => namesOfCountry(country).some((name) => plainMerchant(name) === wanted),
  )
  // Those of the company can be too small to be among the first ones of the list.
  const listed = searchCities(text, language, MOST_FOUND)
  const found = [...listed, ...ownCities.filter(({ id }) => listed.every((each) => each.id !== id))]
  // For Singapore the city comes first, and for France the country and not Franceville.
  const isFirst = ({ id }: { id: number }) =>
    id === found[0]?.id && LANGUAGES.some((each) => plainMerchant(cityById(id)?.names[each] ?? '') === wanted)
  const [first, rest] = halves(found, isFirst)
  const cities = rest.toSorted((one, other) => rankOf(isOwn(other), other.name) - rankOf(isOwn(one), one.name))
  const countries = others.toSorted(
    (one, other) =>
      rankOf(ownCountries.has(other.country), other.name) - rankOf(ownCountries.has(one.country), one.name),
  )

  const start = [
    ...towns,
    ...first.map(placeOfCity),
    ...called.map(({ country }) => ({ country, city: null, cityId: null })),
  ]
  const room = Math.max(MOST_FOUND - start.length - Math.min(countries.length, COUNTRIES_KEPT), 0)
  return [
    ...start,
    ...cities.slice(0, room).map(placeOfCity),
    ...countries.map(({ country }) => ({ country, city: null, cityId: null })),
  ]
    .slice(0, MOST_FOUND)
    .map((place) => named(place, language))
}

const placeOfCity = ({ id, name, country }: NamedCity) => ({ country, city: name, cityId: id })

/** Those that are so, and the others, each in the order that they had. */
const halves = <Item>(items: readonly Item[], isSo: (item: Item) => boolean): [Item[], Item[]] => [
  items.filter(isSo),
  items.filter((item) => !isSo(item)),
]

const countryNames = new Map<string, string[]>()

/** The names of a country in the four languages, with short ones such as UK and USA. */
function namesOfCountry(country: string): string[] {
  const known = countryNames.get(country)
  if (known) return known
  const names = LANGUAGES.flatMap((language) =>
    (['long', 'short'] as const).map(
      (style) => new Intl.DisplayNames(language, { type: 'region', style }).of(country) ?? country,
    ),
  )
  const all = [...new Set([...names, ...(country === 'US' ? ['USA'] : [])])]
  countryNames.set(country, all)
  return all
}

type PlacedNight = PolicyPlace & { country: string }

/**
 * The places with an amount of their own for a night, each once: the team can have one where the others have one too, and
 * a city can be there by its name and also by its number, which is the one that counts.
 */
function nightsOf(policy: Policy | null): PlacedNight[] {
  if (policy === null || policy.hotels.level === null) return []
  const places = new Map<string, PlacedNight>()
  for (const each of [...policy.amounts, ...policy.exceptions]) {
    if (each.subject !== 'night' || each.country === null) continue
    const { country, city } = each
    const cityId = cityOf(each)?.id ?? null
    const key = cityId === null ? `${country}|${plainMerchant(city ?? '')}` : String(cityId)
    if (!places.has(key)) places.set(key, { country, city, cityId })
  }
  return [...places.values()]
}

/**
 * The places of the company itself. Of many, those where the most people live, since nobody counts where colleagues go.
 * The nearest comes first. Countries come last, because a country is nowhere in particular.
 */
export function ownPlaces(policy: Policy | null, home: Position | null, language: Language): NamedPlace[] {
  const placed = nightsOf(policy).map((place) => {
    const city = cityOf(place)
    return {
      place: named(place, language),
      rank: place.city === null ? -1 : (city?.people ?? 0),
      km: home === null || city === null ? Number.POSITIVE_INFINITY : straightLineKm(home, city),
    }
  })
  return placed
    .toSorted((one, other) => other.rank - one.rank)
    .slice(0, MOST_FOUND)
    .toSorted((one, other) => (one.km === other.km ? 0 : one.km - other.km))
    .map(({ place }) => place)
}

/** What a night may cost there for the person, or null where nothing says it. */
export function nightAt(policy: Policy | null, place: PolicyPlace) {
  return policy === null || policy.hotels.level === null ? null : amountFor(policy, 'night', place)
}
