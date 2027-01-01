import {
  ANY_COUNTRY_CODES,
  type AnyCountry,
  COUNTRY_CODES,
  isAnyCountry,
  isTimeZone,
  type RegionalLocale,
  TIME_ZONES,
  type TimeZone,
} from '@reimbear/core'
import type common from './locales/en/common.json'

type Area = keyof typeof common.timeZone.areas

/** Cities that some browsers still list under the name they had before, by the name that people there look for. */
const NAMES_OF_TODAY: Readonly<Record<string, string>> = {
  Asmera: 'Asmara',
  Calcutta: 'Kolkata',
  Faeroe: 'Faroe',
  Godthab: 'Nuuk',
  Katmandu: 'Kathmandu',
  Kiev: 'Kyiv',
  Ponape: 'Pohnpei',
  Rangoon: 'Yangon',
  Saigon: 'Ho Chi Minh City',
  Truk: 'Chuuk',
}

/**
 * A time zone as people look for it, by its city: `America/Argentina/Buenos_Aires` is "Buenos Aires, Argentina" in
 * America. Null for one that names no city, such as `UTC`.
 */
export function cityOf(timeZone: TimeZone): { area: Area; city: string } | null {
  const [area = '', ...rest] = timeZone.split('/')
  const names = rest.reverse().map((name) => (NAMES_OF_TODAY[name] ?? name).replaceAll('_', ' '))
  return names.length === 0 || area === 'Etc' ? null : { area: area as Area, city: names.join(', ') }
}

/** Every time zone that this browser can count in. */
export const allTimeZones = (): TimeZone[] => [...Intl.supportedValuesOf('timeZone'), 'UTC'].filter(isTimeZone)

/** The time zone of this device, or null where the browser does not say it. */
export function zoneOfDevice(locale: RegionalLocale): TimeZone | null {
  const { timeZone } = new Intl.DateTimeFormat(locale).resolvedOptions()
  return isTimeZone(timeZone) ? timeZone : null
}

/** The time zones of a country, as far as the browser knows them: not every one does. */
function zonesIn(country: AnyCountry): readonly string[] {
  const place = new Intl.Locale(`und-${country}`) as Intl.Locale & { getTimeZones?: () => string[] | undefined }
  return place.getTimeZones?.() ?? (isOurs(country) ? [TIME_ZONES[country]] : [])
}
const isOurs = (country: AnyCountry): country is keyof typeof TIME_ZONES => Object.hasOwn(TIME_ZONES, country)

/**
 * The country to propose on this device: that of its language, as in `fr-CH`, when the time zone is one of that country.
 * Otherwise that of the time zone, because many people everywhere have a browser in the English of the United States.
 *
 * Null when the zone is of no country, such as `UTC`, or when the browser does not know of which: a country cannot be
 * changed later, so the language alone is only taken where there is no zone that could contradict it.
 */
export function countryOfDevice(timeZone: TimeZone | null): AnyCountry | null {
  const { region } = new Intl.Locale(navigator.language)
  const spoken = isAnyCountry(region) ? region : null
  if (timeZone === null) return spoken
  const isThere = (country: AnyCountry) => zonesIn(country).includes(timeZone)
  if (spoken !== null && isThere(spoken)) return spoken
  // The countries that we have rules for first: two countries can share a zone.
  return COUNTRY_CODES.find(isThere) ?? ANY_COUNTRY_CODES.find(isThere) ?? null
}
