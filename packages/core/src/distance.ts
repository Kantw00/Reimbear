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
