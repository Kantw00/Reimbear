import { formatNumber, type RegionalLocale } from '@reimbear/core'

/** What the server takes: from a hundred metres to half of the way around the earth. */
export const SHORTEST = 100
export const LONGEST = 20_000_000
/** What the message beside the field shows, for the decimal mark. */
export const EXAMPLE = 48_500

/**
 * A point or a comma is always a decimal mark, before metres at the finest: `12.345` is twelve kilometres, and never
 * twelve thousand as the same amount of money would be. Thousands are set apart with a space or an apostrophe.
 */
const KILOMETRES = /^(?<whole>\d+|\d{1,3}(?:(?<mark>[ '])\d{3})(?:\k<mark>\d{3})*)(?:[.,](?<decimals>\d{1,3}))?$/

/** Reads kilometres as a person types them, in the writing of any of the four languages, or gives null. */
export function metresOf(typed: string): number | null {
  const text = typed
    .trim()
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/’/g, "'")
  const { whole, decimals = '' } = KILOMETRES.exec(text)?.groups ?? {}
  if (whole === undefined) return null
  const metres = Number(whole.replace(/\D/g, '') + decimals.padEnd(3, '0'))
  return metres >= SHORTEST && metres <= LONGEST ? metres : null
}

/** Kilometres to the metre as the field reads them back, so without a mark between the thousands. */
export function kilometresText(metres: number, locale: RegionalLocale): string {
  const digits = { maximumFractionDigits: 3, useGrouping: false }
  return formatNumber(Math.round(metres) / 1000, locale, digits)
}
