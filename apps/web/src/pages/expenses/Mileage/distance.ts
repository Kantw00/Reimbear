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

/** What a text can mean that has one mark before three digits, such as `1,284`. */
export type TwoDistances = {
  /** The mark is that of the decimals: a little more than one. */
  decimals: Distance
  /** The mark groups thousands: 1284. */
  thousands: Distance
}
const ONE_MARK = /^(?<whole>[1-9]\d{0,2})[.,](?<three>\d{3})$/

/**
 * A point or a comma is a decimal mark, before metres at the finest. Where it could group thousands instead, the person
 * is asked. A space or an apostrophe always does.
 */
const KILOMETRES = /^(?<whole>\d+|\d{1,3}(?:(?<mark>[ '])\d{3})(?:\k<mark>\d{3})*)(?:[.,](?<decimals>\d{1,3}))?$/
/** The same with hundredths at the finest. */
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

/** Reads kilometres in which a point or a comma is a decimal mark, as this page writes them, or gives null. */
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
 * The two meanings of a text such as `1,284`, or null when it has one or none. In miles the smaller one is rounded to the
 * hundredth that a distance can have: the person sees it before they choose it. No trip is longer than the longest one,
 * so `48.500` has one meaning in kilometres.
 */
function twoIn(typed: string, unit: DistanceUnit): TwoDistances | null {
  const { whole, three } = ONE_MARK.exec(typed.trim())?.groups ?? {}
  if (whole === undefined || three === undefined) return null
  const thousandths = Number(whole + three)
  const isMiles = unit === 'mile'
  if (thousandths > (isMiles ? (LIMITS.mile.most.hundredthsOfMile ?? 0) / 100 : LONGEST / 1_000)) return null
  return isMiles
    ? { decimals: ofMiles(Math.round(thousandths / 10)), thousands: ofMiles(thousandths * 100) }
    : { decimals: { metres: thousandths }, thousands: { metres: thousandths * 1_000 } }
}

export const isTwoDistances = (read: Distance | TwoDistances | null): read is TwoDistances =>
  read !== null && 'decimals' in read

/**
 * Reads a distance that is typed in a unit, or gives null. Where the text can mean two, both are returned, and only the
 * person who typed it can say which one. `known` are the distances that were measured or stored, in the same unit: read
 * back, each is itself. Its metres say more than its miles, and it can be shorter than a tenth of a mile.
 */
export function readDistance(
  typed: string,
  unit: DistanceUnit,
  known: readonly Distance[] = [],
): Distance | TwoDistances | null {
  const two = twoIn(typed, unit)
  if (two !== null) return two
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

/**
 * A distance as an answer to which of two is meant. It has no mark between its thousands, because `1.284 km` would look
 * like the other answer.
 */
export const choiceText = (distance: Distance, unit: DistanceUnit, locale: RegionalLocale): string =>
  formatNumber(unit === 'mile' ? (distance.hundredthsOfMile ?? 0) / 100 : distance.metres / 1_000, locale, {
    style: 'unit',
    unit: unit === 'mile' ? 'mile' : 'kilometer',
    maximumFractionDigits: 3,
    useGrouping: false,
  })
