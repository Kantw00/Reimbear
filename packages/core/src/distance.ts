import type { DistanceUnit } from './company-defaults.ts'
import type { RegionalLocale } from './locale.ts'
import { assertWhole, divideRounded } from './money.ts'
import { formatNumber } from './numbers.ts'

/**
 * How far it is, in whole metres, which serve to compare distances. One that was written down in miles has these too, in
 * hundredths, and is paid and shown by them: its metres are rounded.
 */
export type Distance = { metres: number; hundredthsOfMile?: number | null | undefined }

/** An international mile, in millimetres: it is 1,609.344 metres exactly. */
export const MILLIMETRES_IN_MILE = 1_609_344n

/** The metres of a distance in hundredths of a mile, rounded once. */
export function metresIn(hundredthsOfMile: number): number {
  assertDistance(hundredthsOfMile, 'the distance in hundredths of a mile')
  return divideRounded(BigInt(hundredthsOfMile) * MILLIMETRES_IN_MILE, 100_000n)
}

/** The hundredths of a mile in a distance in metres, rounded once. Double a way before, and not after. */
export function hundredthsOfMileIn(metres: number): number {
  assertDistance(metres, 'the distance in metres')
  return divideRounded(BigInt(metres) * 100_000n, MILLIMETRES_IN_MILE)
}

/** Refuses what is not a distance in whole units. */
export function assertDistance(value: number, name: string): void {
  assertWhole(value, name)
  if (value < 0) throw new RangeError(`A distance cannot be negative: ${name} is ${value}`)
}

/** The unit that a distance was written down in. */
export function unitOf({ hundredthsOfMile }: Distance): DistanceUnit {
  return hundredthsOfMile == null ? 'km' : 'mile'
}

const inHundredths = ({ metres, hundredthsOfMile }: Distance): number => hundredthsOfMile ?? hundredthsOfMileIn(metres)

/** The same distance, written down in a unit. Its metres never move, so nothing is lost on the way back. */
export function inUnit<Of extends Distance>(
  unit: DistanceUnit,
  distance: Of,
): Of & { hundredthsOfMile: number | null } {
  return { ...distance, hundredthsOfMile: unit === 'mile' ? inHundredths(distance) : null }
}

/** Whether a distance is this many metres, as far as its own unit can tell. */
export function isSameDistance(distance: Distance, metres: number): boolean {
  if (distance.metres === metres) return true
  return unitOf(distance) === 'mile' && distance.hundredthsOfMile === hundredthsOfMileIn(metres)
}

/**
 * Writes a distance in the unit of the company, for whoever reads `locale`: `30.25 mi`, or `48.5 km`. It has as many
 * decimals as a person can type, or at most as many as are asked for.
 */
export function formatDistance(
  distance: Distance,
  unit: DistanceUnit,
  locale: RegionalLocale,
  { decimals }: { decimals?: number } = {},
): string {
  const isInMiles = unit === 'mile'
  return formatNumber(isInMiles ? inHundredths(distance) / 100 : distance.metres / 1_000, locale, {
    style: 'unit',
    unit: isInMiles ? 'mile' : 'kilometer',
    maximumFractionDigits: decimals ?? (isInMiles ? 2 : 3),
  })
}

/** A place on the earth, in degrees. */
export type Position = { lat: number; lon: number }

/** The mean radius of the earth. */
const EARTH_RADIUS_METRES = 6_371_009

/** The metres between two places in a straight line over the ground, by the haversine formula. They are not rounded. */
export function straightLineMetres(from: Position, to: Position): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180
  const halfSine = (degrees: number) => Math.sin(radians(degrees) / 2) ** 2
  const across = Math.cos(radians(from.lat)) * Math.cos(radians(to.lat)) * halfSine(to.lon - from.lon)
  // Rounding can bring opposite points just above 1, which has no arcsine.
  return 2 * EARTH_RADIUS_METRES * Math.asin(Math.sqrt(Math.min(1, halfSine(to.lat - from.lat) + across)))
}

/** The same in whole kilometres. */
export function straightLineKm(from: Position, to: Position): number {
  return Math.round(straightLineMetres(from, to) / 1_000)
}
