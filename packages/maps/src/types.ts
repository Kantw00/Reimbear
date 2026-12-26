/** The languages that places are named in. */
export type Language = 'en' | 'fr' | 'de' | 'it'

export type VehicleKind = 'car' | 'motorcycle' | 'moped' | 'bicycle'

/** In degrees. */
export type Point = { lat: number; lon: number }

export type FoundPlace = Point & {
  /** What to write in a field, such as `Bundesplatz 3, 3011 Bern`. The country is named when it is another one. */
  text: string
  /** Its first line, such as `Bundesplatz 3`. */
  name: string
  /** Its second line, such as `3011 Bern, Switzerland`. It can be empty. */
  detail: string
}

/**
 * Why the provider gave nothing: it refuses the key, the account has used up what it may ask, or there was no answer
 * that can be used.
 */
export type MapsFailure = 'key-refused' | 'limit' | 'down'

export type Suggested = { ok: true; places: FoundPlace[] } | { ok: false; reason: MapsFailure }
export type Measured =
  | { ok: true; metres: number; seconds: number; hasFerry: boolean; hasToll: boolean }
  | { ok: false; reason: MapsFailure | 'no-way' }
export type KeyCheck = { ok: true } | { ok: false; reason: MapsFailure }

/** What finds places and measures ways. Each call makes one request at most, and none of them throws. */
export type Maps = {
  /** Who does it, as people are told. */
  name: string
  /** Up to five places that a text can mean, the best first. `country` is where they are looked for first. */
  suggest(text: string, hints: { language: Language; country: string }): Promise<Suggested>
  /**
   * The usual road from one point to another: 100 metres to 20,000 kilometres, and no shorter than the straight line.
   * Any other distance is `no-way`.
   */
  measure(from: Point, to: Point, vehicleKind: VehicleKind): Promise<Measured>
  checkKey(): Promise<KeyCheck>
}
