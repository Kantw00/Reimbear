import { type Distance, type DistanceUnit, formatNumber, metresIn, type RegionalLocale } from '@reimbear/core'

/** What the server takes: from a hundred metres to half of the way around the earth. */
export const SHORTEST = 100
export const LONGEST = 20_000_000
/** What the message beside the field shows, for the decimal mark. */
export const EXAMPLE = 48_500

const ofMiles = (hundredthsOfMile: number): Distance => ({ metres: metresIn(hundredthsOfMile), hundredthsOfMile })

/** The same of each unit. In miles that is from a tenth of one, as far as 20,000 km. */
export const LIMITS: Record<DistanceUnit, { least: Distance; most: Distance; example: Distance }> = {
  km: { least: { metres: SHORTEST }, most: { metres: LONGEST }, example: { metres: EXAMPLE } },
  mile: { least: ofMiles(10), most: ofMiles(1_242_700), example: ofMiles(3_025) },
}

/**
 * A point or a comma is always a decimal mark, before metres at the finest: `12.345` is twelve kilometres, and never
 * twelve thousand as the same amount of money would be. Thousands are set apart with a space or an apostrophe.
 */
const KILOMETRES = /^(?<whole>\d+|\d{1,3}(?:(?<mark>[ '])\d{3})(?:\k<mark>\d{3})*)(?:[.,](?<decimals>\d{1,3}))?$/
/** The same with hundredths at the finest. So `1,250` is no distance in miles: it could be meant as thousands. */
const MILES = /^(?<whole>\d+|\d{1,3}(?:(?<mark>[ '])\d{3})(?:\k<mark>\d{3})*)(?:[.,](?<decimals>\d{1,2}))?$/

/** Reads a number as a person types it, in the writing of any of the four languages, as so many of its last decimal. */
function readNumber(typed: string, pattern: RegExp, digits: number): number | null {
  const text = typed
    .trim()
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/’/g, "'")
  const { whole, decimals = '' } = pattern.exec(text)?.groups ?? {}
  return whole === undefined ? null : Number(whole.replace(/\D/g, '') + decimals.padEnd(digits, '0'))
}

const isTaken = (metres: number): boolean => metres >= SHORTEST && metres <= LONGEST

/** Reads kilometres, or gives null. */
export function metresOf(typed: string): number | null {
  const metres = readNumber(typed, KILOMETRES, 3)
  return metres !== null && isTaken(metres) ? metres : null
}

/** Reads miles, or gives null. */
function milesOf(typed: string): Distance | null {
  const hundredths = readNumber(typed, MILES, 2)
  const { least, most } = LIMITS.mile
  if (hundredths === null || hundredths < (least.hundredthsOfMile ?? 0)) return null
  return hundredths > (most.hundredthsOfMile ?? 0) ? null : ofMiles(hundredths)
}

/**
 * Reads a distance that is typed in a unit, or gives null. `known` are those that were measured or stored, in the same
 * unit: read back, each is itself. Its metres say more than its miles, and it can be shorter than a tenth of a mile.
 */
export function readDistance(typed: string, unit: DistanceUnit, known: readonly Distance[] = []): Distance | null {
  if (unit === 'km') {
    const metres = metresOf(typed)
    return metres === null ? null : { metres }
  }
  const hundredths = readNumber(typed, MILES, 2)
  const same = known.find((one) => one.hundredthsOfMile === hundredths && isTaken(one.metres))
  return hundredths !== null && same ? same : milesOf(typed)
}

/** Kilometres to the metre as the field reads them back, so without a mark between the thousands. */
export function kilometresText(metres: number, locale: RegionalLocale): string {
  const digits = { maximumFractionDigits: 3, useGrouping: false }
  return formatNumber(Math.round(metres) / 1000, locale, digits)
}

/** A distance as the field reads it back: kilometres, or miles where it has them. */
export function distanceText({ metres, hundredthsOfMile }: Distance, locale: RegionalLocale): string {
  if (hundredthsOfMile == null) return kilometresText(metres, locale)
  return formatNumber(Math.round(hundredthsOfMile) / 100, locale, { maximumFractionDigits: 2, useGrouping: false })
}
