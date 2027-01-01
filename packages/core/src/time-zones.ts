import { type Country, isCountry } from './countries.ts'
import type { AnyCountry } from './country-codes.ts'

/**
 * The name of a time zone in the IANA database, such as `America/Los_Angeles`. The type keeps a country from being taken
 * for a zone. The old names without a stroke, such as `Japan` or `EST`, are left out: `GB` is one of them.
 */
export type TimeZone = `${string}/${string}` | 'UTC'

/**
 * The time zone of the capital of each country, by its name in the IANA database:
 * https://data.iana.org/time-zones/tzdb/zone.tab
 */
export const TIME_ZONES: Readonly<Record<Country, TimeZone>> = {
  AT: 'Europe/Vienna',
  BE: 'Europe/Brussels',
  BG: 'Europe/Sofia',
  CH: 'Europe/Zurich',
  CY: 'Asia/Nicosia',
  CZ: 'Europe/Prague',
  DE: 'Europe/Berlin',
  DK: 'Europe/Copenhagen',
  EE: 'Europe/Tallinn',
  ES: 'Europe/Madrid',
  FI: 'Europe/Helsinki',
  FR: 'Europe/Paris',
  GR: 'Europe/Athens',
  HR: 'Europe/Zagreb',
  HU: 'Europe/Budapest',
  IE: 'Europe/Dublin',
  IT: 'Europe/Rome',
  LT: 'Europe/Vilnius',
  LU: 'Europe/Luxembourg',
  LV: 'Europe/Riga',
  MT: 'Europe/Malta',
  NL: 'Europe/Amsterdam',
  PL: 'Europe/Warsaw',
  PT: 'Europe/Lisbon',
  RO: 'Europe/Bucharest',
  SE: 'Europe/Stockholm',
  SI: 'Europe/Ljubljana',
  SK: 'Europe/Bratislava',
}

const ZONE_NAME = /^(?:UTC|[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)+)$/

/** Tells whether a value is the name of a time zone that this runtime knows. */
export function isTimeZone(value: unknown): value is TimeZone {
  if (typeof value !== 'string' || !ZONE_NAME.test(value)) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: value })
    return true
  } catch {
    return false
  }
}

/**
 * The time zone of a company. One that was made before companies had a zone of their own has that of its country. There
 * is none to take for a country without rules: this throws, because every day of the company would be a guess.
 */
export function timeZoneOf({ country, timeZone }: { country: AnyCountry; timeZone: TimeZone | null }): TimeZone {
  if (timeZone !== null) return timeZone
  if (isCountry(country)) return TIME_ZONES[country]
  throw new RangeError(`A company in ${country} has no time zone`)
}

/** The zone in which each day begins first, 14 hours ahead of UTC. The sign of these names is the other way round. */
const FURTHEST_AHEAD: TimeZone = 'Etc/GMT-14'

/**
 * The latest day that has begun somewhere on earth, written YYYY-MM-DD. Whoever spends money or drives can be ahead of
 * their company, so an expense may carry it. A later day is a mistake everywhere.
 */
export const latestDay = (now: Date): string => todayIn(FURTHEST_AHEAD, now)

/** The day it is in a time zone, written YYYY-MM-DD, wherever the server is. Throws without a zone that exists. */
export function todayIn(timeZone: TimeZone, now: Date): string {
  // Without a zone, `Intl` would take that of the server and say nothing.
  if (!ZONE_NAME.test(timeZone)) throw new RangeError(`Not the name of a time zone: ${JSON.stringify(timeZone)}`)
  const parts = new Intl.DateTimeFormat('en-u-ca-gregory-nu-latn', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  // Put together by hand, because the order and the separators of a language can change with the runtime.
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((found) => found.type === type)?.value
  return `${part('year')}-${part('month')}-${part('day')}`
}
