import { afterEach, describe, expect, test, vi } from 'vitest'
import { createGeoapifyMaps, type GeoapifyOptions, type VehicleKind } from '../src/index.ts'
import { failure, json, PARLIAMENT, type Provider, type Reply, startProvider, WAY } from './provider.ts'

const KEY = 'the-key-of-the-company-1234'
const HINTS = { language: 'fr', country: 'CH' } as const
const BERN = { lat: 46.94657, lon: 7.44414 }
const THUN = { lat: 46.75493, lon: 7.62971 }
/** Over 128 km from Bern in a straight line. */
const AIRPORT = { lat: 46.23103, lon: 6.10944 }

let provider: Provider | undefined

afterEach(async () => {
  await provider?.close()
  provider = undefined
})

async function mapsWith(reply: Reply, options: Partial<GeoapifyOptions> = {}) {
  await provider?.close()
  provider = await startProvider(reply)
  return { maps: createGeoapifyMaps({ apiKey: KEY, baseUrl: provider.url, ...options }), received: provider.received }
}

/** The headers of our own, and those that `fetch` adds to every request. */
const HEADERS = {
  accept: 'application/json',
  'x-api-key': KEY,
  'accept-encoding': expect.any(String),
  'accept-language': '*',
  connection: 'keep-alive',
  host: expect.stringMatching(/^127\.0\.0\.1:/),
  'sec-fetch-mode': 'cors',
  'user-agent': 'node',
}

describe('what leaves the server', () => {
  test('to propose places: the text, the language, the country, and the key in its header', async () => {
    const { maps, received } = await mapsWith(json({ results: [] }))
    await maps.suggest('Bundesplatz 3 & Söhne', HINTS)
    expect(received).toEqual([{ method: 'GET', path: expect.any(String), headers: HEADERS, body: '' }])
    const { pathname, searchParams } = new URL(received[0]?.path ?? '', 'http://provider')
    expect(pathname).toBe('/v1/geocode/autocomplete')
    expect(Object.fromEntries(searchParams)).toEqual({
      text: 'Bundesplatz 3 & Söhne',
      lang: 'fr',
      limit: '5',
      format: 'json',
      bias: 'countrycode:ch',
    })
  })

  test('to measure a way: two points and the kind of vehicle', async () => {
    const { maps, received } = await mapsWith(json({ results: [WAY] }))
    await maps.measure(BERN, THUN, 'car')
    expect(received).toEqual([{ method: 'GET', path: expect.any(String), headers: HEADERS, body: '' }])
    const { pathname, searchParams } = new URL(received[0]?.path ?? '', 'http://provider')
    expect(pathname).toBe('/v1/routing')
    expect(Object.fromEntries(searchParams)).toEqual({
      waypoints: '46.94657,7.44414|46.75493,7.62971',
      mode: 'drive',
      units: 'metric',
      format: 'json',
    })
  })

  test('to test the key: the name of a city', async () => {
    const { maps, received } = await mapsWith(json({ results: [] }))
    expect(await maps.checkKey()).toEqual({ ok: true })
    expect(received.map(({ path }) => path)).toEqual(['/v1/geocode/autocomplete?text=Bern&limit=1&format=json'])
    expect(received[0]?.headers).toEqual(HEADERS)
  })

  test('to the servers in the European Union, unless a test says otherwise', async () => {
    const asked = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ results: [] }))
    await createGeoapifyMaps({ apiKey: KEY }).suggest('Bern', HINTS)
    expect(new URL(String(asked.mock.calls[0]?.[0])).origin).toBe('https://api-eu.geoapify.com')
    asked.mockRestore()
  })

  test('never to another address that an answer names', async () => {
    const other = await startProvider(json({ results: [WAY] }))
    const { maps } = await mapsWith((response) => {
      response.writeHead(307, { location: other.url })
      response.end()
    })
    expect(await maps.measure(BERN, THUN, 'car')).toEqual({ ok: false, reason: 'down' })
    expect(other.received).toEqual([])
    await other.close()
  })
})

describe('places', () => {
  const placesOf = async (...results: object[]) => (await mapsWith(json({ results }))).maps.suggest('Bern', HINTS)

  test('have a text without the country at home, and with it elsewhere', async () => {
    const paris = {
      ...{ formatted: '10 Rue de Rivoli, 75004 Paris, France', country: 'France', country_code: 'fr' },
      ...{ address_line1: '10 Rue de Rivoli', address_line2: '75004 Paris, France', lat: 48.85552, lon: 2.36002 },
    }
    expect(await placesOf(PARLIAMENT, paris)).toEqual({
      ok: true,
      places: [
        { text: 'Bundesplatz 3, 3011 Bern', name: 'Bundesplatz 3', detail: '3011 Bern, Switzerland', ...BERN },
        {
          text: '10 Rue de Rivoli, 75004 Paris, France',
          name: '10 Rue de Rivoli',
          detail: '75004 Paris, France',
          lat: 48.85552,
          lon: 2.36002,
        },
      ],
    })
  })

  test('are named by their text when they have no lines, and a country keeps its name', async () => {
    const country = { formatted: 'Switzerland', country: 'Switzerland', country_code: 'ch', lat: 46.8, lon: 8.2 }
    expect(await placesOf(country)).toEqual({
      ok: true,
      places: [{ text: 'Switzerland', name: 'Switzerland', detail: '', lat: 46.8, lon: 8.2 }],
    })
  })

  test('are five at most, and none twice', async () => {
    const numbered = Array.from({ length: 7 }, (_, n) => ({ ...PARLIAMENT, formatted: `Bundesplatz ${n}, 3011 Bern` }))
    const found = await placesOf(PARLIAMENT, PARLIAMENT, ...numbered)
    expect(found.ok && found.places.map(({ text }) => text)).toEqual([
      'Bundesplatz 3, 3011 Bern',
      ...[0, 1, 2, 4].map((n) => `Bundesplatz ${n}, 3011 Bern`),
    ])
  })
})

describe('a way', () => {
  test('has its metres and its seconds, and says when it takes a ferry or a toll road', async () => {
    const plain = await mapsWith(json({ results: [WAY] }))
    expect(await plain.maps.measure(BERN, THUN, 'car')).toEqual({
      ...{ ok: true, metres: 41763, seconds: 1943.02 },
      ...{ hasFerry: false, hasToll: false },
    })
    const { maps } = await mapsWith(json({ results: [{ ...WAY, toll: true, ferry: true }] }))
    expect(await maps.measure(BERN, THUN, 'car')).toMatchObject({ hasFerry: true, hasToll: true })
  })

  test.each<[VehicleKind, string]>([
    ['car', 'drive'],
    ['motorcycle', 'motorcycle'],
    ['moped', 'scooter'],
    ['bicycle', 'bicycle'],
  ])('is that of a %s', async (kind, mode) => {
    const { maps, received } = await mapsWith(json({ results: [WAY] }))
    await maps.measure(BERN, THUN, kind)
    expect(new URL(received[0]?.path ?? '', 'http://provider').searchParams.get('mode')).toBe(mode)
  })

  test.each<[string, Reply]>([
    ['an empty answer', json({ results: [] })],
    ['a bad request', failure(400, 'Too long distance between locations.')],
    ['any other refusal', failure(422)],
  ])('is not there after %s', async (_, reply) => {
    const { maps } = await mapsWith(reply)
    expect(await maps.measure(BERN, THUN, 'car')).toEqual({ ok: false, reason: 'no-way' })
  })

  const measured = async (way: object, from = BERN, to = AIRPORT) => {
    const { maps } = await mapsWith(json({ results: [{ ...WAY, ...way }] }))
    return maps.measure(from, to, 'car')
  }
  const NO_WAY = { ok: false, reason: 'no-way' }

  test.each([
    ['miles', { distance: 160, distance_units: 'miles' }],
    ['miles, even when the number could be metres', { distance: 160_000, distance_units: 'miles' }],
    ['no unit', { distance: 160_000, distance_units: undefined }],
    ['no distance', { distance: undefined }],
    ['no length', { distance: 0 }],
  ])('is not one with %s', async (_, way) => {
    expect(await measured(way)).toEqual(NO_WAY)
  })

  test('has a hundred metres at least', async () => {
    const nextDoor = { lat: BERN.lat + 0.0005, lon: BERN.lon }
    expect(await measured({ distance: 99.9 }, BERN, nextDoor)).toEqual(NO_WAY)
    expect(await measured({ distance: 100 }, BERN, nextDoor)).toMatchObject({ ok: true, metres: 100 })
  })

  test('has twenty thousand kilometres at most', async () => {
    expect(await measured({ distance: 20_000_001 })).toEqual(NO_WAY)
    expect(await measured({ distance: 20_000_000 })).toMatchObject({ ok: true, metres: 20_000_000 })
  })

  test('is no shorter than the straight line, but for one percent', async () => {
    // One degree of a meridian is 6,371,009 m x pi / 180 = 111,195 m, and 99% of it is 110,083 m.
    const [south, north] = [
      { lat: 46, lon: 7 },
      { lat: 47, lon: 7 },
    ]
    expect(await measured({ distance: 110_082 }, south, north)).toEqual(NO_WAY)
    expect(await measured({ distance: 110_084 }, south, north)).toMatchObject({ ok: true })
    // At 60 degrees north, a degree of longitude is half as long.
    const [west, east] = [
      { lat: 60, lon: 10 },
      { lat: 60, lon: 11 },
    ]
    expect(await measured({ distance: 55_000 }, west, east)).toEqual(NO_WAY)
    expect(await measured({ distance: 55_100 }, west, east)).toMatchObject({ ok: true })
    expect(await measured({ distance: 1_000 })).toEqual(NO_WAY)
  })
})

describe('without an answer that can be used', () => {
  const brokenAnswers: [string, Reply][] = [
    ['an error of the provider', failure(500, 'Request failed, please try again later')],
    [
      'a page instead of JSON',
      (response) => {
        response.writeHead(200, { 'content-type': 'text/html' })
        response.end('<html>Please sign in to the network</html>')
      },
    ],
    ['another form', json({ features: [] })],
    ['a result without a number', json({ results: [{ formatted: 'Bern', lat: '46.9', distance: '41763' }] })],
    ['a result outside of the world', json({ results: [{ ...PARLIAMENT, lat: 460, distance: 41763, time: 1e12 }] })],
    [
      'a lost connection',
      (response) => {
        response.writeHead(200, { 'content-type': 'application/json', 'content-length': '1000' })
        response.write('{"results": [')
        setTimeout(() => response.destroy(), 10)
      },
    ],
  ]
  const failures: [string, Reply, string][] = [
    ['a key that is refused', failure(401, 'Invalid apiKey'), 'key-refused'],
    ['a key that may not do it', failure(403), 'key-refused'],
    ['too many requests', failure(429, 'Quota exceeded'), 'limit'],
    ...brokenAnswers.map(([name, reply]): [string, Reply, string] => [name, reply, 'down']),
  ]

  test.each(failures)('%s is told by its reason alone', async (_, reply, reason) => {
    const { maps, received } = await mapsWith(reply)
    expect(await maps.suggest('Bern', HINTS)).toEqual({ ok: false, reason })
    expect(await maps.measure(BERN, THUN, 'car')).toEqual({ ok: false, reason })
    // No request is made twice.
    expect(received).toHaveLength(2)
  })

  test.each([
    ['a key that is refused', failure(401), 'key-refused'],
    ['too many requests', failure(429), 'limit'],
    ['a bad request', failure(400), 'down'],
    ['an error of the provider', failure(500), 'down'],
  ] as const)('the test of a key tells %s', async (_, reply, reason) => {
    const { maps } = await mapsWith(reply)
    expect(await maps.checkKey()).toEqual({ ok: false, reason })
  })

  test('nobody listens, or the name is not found', async () => {
    const { maps } = await mapsWith(json({}))
    await provider?.close()
    provider = undefined
    expect(await maps.suggest('Bern', HINTS)).toEqual({ ok: false, reason: 'down' })
  })

  test('a key that no header can hold is refused without a request', async () => {
    const { maps, received } = await mapsWith(json({ results: [WAY] }), { apiKey: 'a key\nwith a line' })
    expect(await maps.checkKey()).toEqual({ ok: false, reason: 'key-refused' })
    expect(await maps.measure(BERN, THUN, 'car')).toEqual({ ok: false, reason: 'key-refused' })
    expect(received).toEqual([])
  })

  test('a proposal is waited for three seconds, a way eight, and the test of a key five', async () => {
    const waits = vi.spyOn(AbortSignal, 'timeout')
    const { maps } = await mapsWith(json({ results: [WAY] }))
    await maps.suggest('Bern', HINTS)
    await maps.measure(BERN, THUN, 'car')
    await maps.checkKey()
    expect(waits.mock.calls).toEqual([[3_000], [8_000], [5_000]])
    waits.mockRestore()
  })

  test('a way that takes longer than a proposal may is still measured', async () => {
    const slow: Reply = (response) => void setTimeout(() => json({ results: [WAY] })(response), 200)
    const { maps } = await mapsWith(slow, { waitsMs: { suggest: 50, checkKey: 50 } })
    expect(await maps.suggest('Bern', HINTS)).toEqual({ ok: false, reason: 'down' })
    expect(await maps.checkKey()).toEqual({ ok: false, reason: 'down' })
    expect(await maps.measure(BERN, THUN, 'car')).toMatchObject({ ok: true, metres: 41763 })
  })

  test('an answer is waited for so long, also once it has started', async () => {
    const silent = await mapsWith(() => {}, { waitsMs: { suggest: 50 } })
    expect(await silent.maps.suggest('Bern', HINTS)).toEqual({ ok: false, reason: 'down' })
    const { maps } = await mapsWith((response) => void response.write('{"results": ['), { waitsMs: { suggest: 50 } })
    expect(await maps.suggest('Bern', HINTS)).toEqual({ ok: false, reason: 'down' })
  })

  test('a long way comes with every point of its road, of which nothing is kept', async () => {
    const points = Array.from({ length: 200_000 }, (_, n) => [7.44414 + n / 1e6, 46.94657 - n / 1e6])
    const way = { ...WAY, distance: 3_000_000, geometry: [points] }
    expect(JSON.stringify(way).length).toBeGreaterThan(3 * 1024 * 1024)
    const { maps } = await mapsWith(json({ results: [way] }))
    expect(await maps.measure(BERN, THUN, 'car')).toEqual({
      ...{ ok: true, metres: 3_000_000, seconds: 1943.02 },
      ...{ hasFerry: false, hasToll: false },
    })
  })

  test('an answer of more than ten megabytes is not read to its end', async () => {
    const most = 10 * 1024 * 1024
    const padded = (bytes: number): Reply => {
      const text = JSON.stringify({ results: [WAY] })
      return (response) => {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(text + ' '.repeat(bytes - text.length))
      }
    }
    const whole = await mapsWith(padded(most))
    expect(await whole.maps.measure(BERN, THUN, 'car')).toMatchObject({ ok: true })
    const { maps } = await mapsWith(padded(most + 1))
    expect(await maps.measure(BERN, THUN, 'car')).toEqual({ ok: false, reason: 'down' })
  })
})
