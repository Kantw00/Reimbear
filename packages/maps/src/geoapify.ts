import { z } from 'zod'
import type { FoundPlace, KeyCheck, Maps, MapsFailure, Measured, Point, Suggested, VehicleKind } from './types.ts'

/*
 * What leaves the server, all of it. This list is the source of what the product tells people.
 *
 * - `suggest` sends the text as it was typed, the language in which places are named, and the country of the company,
 *   where places are looked for first.
 * - `measure` sends two points in degrees and the kind of vehicle.
 * - `checkKey` sends the word "Bern".
 * - With each of them go fixed words about the form and the length of the answer, and the API key, in a header of its
 *   own: an address can be written in a log on its way. `fetch` adds its own headers, which are the same for every
 *   request: the address of the provider, the name `node`, and what it accepts as an answer.
 * - As with any request, the provider sees the internet address of the server, and the key tells it whose account asks.
 *
 * Nothing else is sent: not the name, the address or the number of the person, not the day of the trip, not what it was
 * for, not the name of the company. An address can be somebody's home, but nothing says so. Whoever adds something to a
 * request adds it to this list, and to what the settings tell the administrator.
 *
 * The provider: https://apidocs.geoapify.com/docs/geocoding/address-autocomplete/ and
 * https://apidocs.geoapify.com/docs/routing/, with its specifications in
 * https://github.com/geoapify/geoapify-openapi-specs, all read on 2026-12-26.
 */

/** The address whose requests stay on servers in the European Union. */
const ADDRESS = 'https://api-eu.geoapify.com'
const MOST_PLACES = 5
/** The answer for a way holds every point of the road: a long one is several megabytes. */
const MOST_BYTES = 10 * 1024 * 1024

/**
 * How long each request is waited for. Somebody is typing while places are looked for, and the next letter asks again.
 * A long way takes the provider longer, and is asked for once.
 */
const WAITS_MS = { suggest: 3_000, measure: 8_000, checkKey: 5_000 }

/** A scooter is what the provider calls a moped: it stays off the motorways. */
const MODES: Record<VehicleKind, string> = {
  car: 'drive',
  motorcycle: 'motorcycle',
  moped: 'scooter',
  bicycle: 'bicycle',
}

const placesAnswer = z.object({
  results: z.array(
    z.object({
      formatted: z.string().min(1),
      address_line1: z.string().optional(),
      address_line2: z.string().optional(),
      country: z.string().optional(),
      country_code: z.string().optional(),
      lat: z.number().min(-90).max(90),
      lon: z.number().min(-180).max(180),
    }),
  ),
})

/** More than three years: anything beyond is a mistake. */
const MOST_SECONDS = 100_000_000

const wayAnswer = z.object({
  results: z.array(
    z.object({
      distance: z.number().optional(),
      distance_units: z.string().optional(),
      time: z.number().nonnegative().max(MOST_SECONDS),
      toll: z.boolean().optional(),
      ferry: z.boolean().optional(),
    }),
  ),
})

/** Less is no way that anyone is paid for, and more is longer than a trip can be. */
const SHORTEST_METRES = 100
const LONGEST_METRES = 20_000_000
/** No road is shorter than the straight line. The earth is no perfect sphere, and a road starts beside the door. */
const OF_STRAIGHT_LINE = 0.99

export type GeoapifyOptions = { apiKey: string; baseUrl?: string; waitsMs?: Partial<typeof WAITS_MS> }

/** What came back: an answer in the form that was asked for, or the status that refused, or null for neither. */
type Answer<T> = { value: T } | { status: number } | null

/** Finds places and measures ways with Geoapify, on the account that the key belongs to. */
export function createGeoapifyMaps({ apiKey, baseUrl = ADDRESS, waitsMs }: GeoapifyOptions): Maps {
  const waits = { ...WAITS_MS, ...waitsMs }
  if (!URL.canParse(baseUrl)) throw new TypeError('baseUrl must be a complete address')
  // Such a key cannot be written in a header, and the error of the runtime would quote it.
  const isKeyPossible = /^[\x21-\x7e]+$/.test(apiKey)

  /** The errors of `fetch` can hold the address, and with it what somebody typed. None of them leaves this function. */
  async function ask<T>(
    path: string,
    query: Record<string, string>,
    { form, waitMs }: { form: z.ZodType<T>; waitMs: number },
  ): Promise<Answer<T>> {
    if (!isKeyPossible) return { status: 401 }
    try {
      const response = await fetch(new URL(`${path}?${new URLSearchParams(query)}`, baseUrl), {
        headers: { accept: 'application/json', 'x-api-key': apiKey },
        // It would take the key and the text to another address.
        redirect: 'error',
        signal: AbortSignal.timeout(waitMs),
      })
      if (!response.ok) {
        await response.body?.cancel()
        return { status: response.status }
      }
      const text = await textOf(response)
      return text === null ? null : { value: form.parse(JSON.parse(text)) }
    } catch {
      return null
    }
  }

  async function suggest(text: string, { language, country }: Parameters<Maps['suggest']>[1]): Promise<Suggested> {
    const answer = await ask(
      '/v1/geocode/autocomplete',
      {
        ...{ text, lang: language, limit: String(MOST_PLACES), format: 'json' },
        bias: `countrycode:${country.toLowerCase()}`,
      },
      { form: placesAnswer, waitMs: waits.suggest },
    )
    if (!hasValue(answer)) return { ok: false, reason: failureOf(answer) }
    const places = new Map<string, FoundPlace>()
    for (const result of answer.value.results) {
      const place = placeOf(result, country)
      if (!places.has(place.text)) places.set(place.text, place)
    }
    return { ok: true, places: [...places.values()].slice(0, MOST_PLACES) }
  }

  async function measure(from: Point, to: Point, vehicleKind: VehicleKind): Promise<Measured> {
    const waypoints = [from, to].map(({ lat, lon }) => `${lat},${lon}`).join('|')
    const query = { waypoints, mode: MODES[vehicleKind], units: 'metric', format: 'json' }
    const answer = await ask('/v1/routing', query, { form: wayAnswer, waitMs: waits.measure })
    if (!hasValue(answer)) {
      const reason = failureOf(answer)
      // The request has a valid form, so the provider refuses these two points: no road joins them.
      const isAboutPoints = reason === 'down' && answer !== null && answer.status >= 400 && answer.status < 500
      return { ok: false, reason: isAboutPoints ? 'no-way' : reason }
    }
    const [way] = answer.value.results
    if (!way) return { ok: false, reason: 'no-way' }
    const {
      distance: metres,
      distance_units: unit,
      time: seconds,
      ferry: hasFerry = false,
      toll: hasToll = false,
    } = way
    // A measure is what a person's own distance is compared with, so a wrong one is worse than none.
    if (metres === undefined || unit !== 'meters' || !isPlausible(metres, from, to)) {
      return { ok: false, reason: 'no-way' }
    }
    return { ok: true, metres, seconds, hasFerry, hasToll }
  }

  async function checkKey(): Promise<KeyCheck> {
    const query = { text: 'Bern', limit: '1', format: 'json' }
    const answer = await ask('/v1/geocode/autocomplete', query, { form: placesAnswer, waitMs: waits.checkKey })
    return hasValue(answer) ? { ok: true } : { ok: false, reason: failureOf(answer) }
  }

  return { name: 'Geoapify', suggest, measure, checkKey }
}

const hasValue = <T>(answer: Answer<T>): answer is { value: T } => answer !== null && 'value' in answer

function failureOf(answer: { status: number } | null): MapsFailure {
  if (answer?.status === 401 || answer?.status === 403) return 'key-refused'
  return answer?.status === 429 ? 'limit' : 'down'
}

const isPlausible = (metres: number, from: Point, to: Point): boolean =>
  metres >= SHORTEST_METRES && metres <= LONGEST_METRES && metres >= OF_STRAIGHT_LINE * straightLine(from, to)

const EARTH_RADIUS_METRES = 6_371_009

/** Metres between two points on a sphere, by the haversine formula. */
function straightLine(from: Point, to: Point): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180
  const halfSine = (degrees: number) => Math.sin(radians(degrees) / 2) ** 2
  const across = Math.cos(radians(from.lat)) * Math.cos(radians(to.lat)) * halfSine(to.lon - from.lon)
  // Rounding can bring opposite points just above 1, which has no arcsine.
  return 2 * EARTH_RADIUS_METRES * Math.asin(Math.sqrt(Math.min(1, halfSine(to.lat - from.lat) + across)))
}

/** The text of an answer, or null when it is too long. */
async function textOf({ body }: Response): Promise<string | null> {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of body ?? []) {
    size += chunk.byteLength
    // Leaving the loop ends the connection.
    if (size > MOST_BYTES) return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function placeOf(result: z.infer<typeof placesAnswer>['results'][number], home: string): FoundPlace {
  const { formatted, address_line1: name = formatted, address_line2: detail = '', country, lat, lon } = result
  const ending = `, ${country}`
  const isAtHome = result.country_code?.toUpperCase() === home.toUpperCase()
  const text = isAtHome && formatted.endsWith(ending) ? formatted.slice(0, -ending.length) : formatted
  return { text, name, detail, lat, lon }
}
