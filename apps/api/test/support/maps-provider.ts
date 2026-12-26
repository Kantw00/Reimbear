import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createGeoapifyMaps } from '@reimbear/maps'
import type { Deps } from '../../src/deps.ts'

/** The key of a company, and that of the installation. */
export const MAPS_KEY = 'the-maps-key-of-the-company-1234'
export const HOST_KEY = 'the-maps-key-of-the-installation'

export type Asked = { path: string; query: Record<string, string>; headers: IncomingHttpHeaders }
export type Reply = (response: ServerResponse, asked: Asked) => void

/** A provider on loopback that records what it is asked. `reply` answers every request until another takes its place. */
export type FakeMaps = { url: string; asked: Asked[]; reply: Reply; close(): Promise<void> }

export async function startFakeMaps(): Promise<FakeMaps> {
  const asked: Asked[] = []
  const server = createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url ?? '', 'http://provider')
    const one = { path: pathname, query: Object.fromEntries(searchParams), headers: request.headers }
    asked.push(one)
    maps.reply(response, one)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const maps: FakeMaps = {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    asked,
    reply: finds,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
  return maps
}

/** Lets a server ask the provider of the tests. */
export function useMaps(deps: Deps, maps: FakeMaps): void {
  deps.mapsFor = ({ apiKey }) => createGeoapifyMaps({ apiKey, baseUrl: maps.url })
}

const json = (response: ServerResponse, status: number, body: unknown) => {
  response.writeHead(status, { 'content-type': 'application/json' })
  response.end(JSON.stringify(body))
}

const SWISS = { country: 'Switzerland', country_code: 'ch' }
const place = (line: string, city: string, lat: number, lon: number) => ({
  ...{ ...SWISS, lat, lon, formatted: `${line}, ${city}, Switzerland` },
  ...{ address_line1: line, address_line2: `${city}, Switzerland` },
})

/** Three public places, by what a person types to find them. */
export const PLACES = {
  parliament: place('Bundesplatz 3', '3003 Bern', 46.94657, 7.44414),
  station: place('Place de la Gare 9', '1003 Lausanne', 46.51672, 6.62911),
  airport: place('Route de l’Aéroport 21', '1215 Genève', 46.23103, 6.10944),
}

const IN_METRES = { distance_units: 'meters' }
/** Metres between the places above. Both ends count, and the other direction is as long. */
const METRES = 101_349

/**
 * Finds each place by its name, and the same way between any two points: 101.3 km in 68 minutes. From the parliament to
 * the airport that is shorter than the straight line, and so no way.
 */
export const finds: Reply = (response, { path, query }) => {
  if (path === '/v1/routing') {
    return json(response, 200, { results: [{ ...IN_METRES, distance: METRES, time: 4_080.4, toll: true }] })
  }
  const found = Object.entries(PLACES).filter(([name]) => name.startsWith((query.text ?? '').toLowerCase()))
  json(response, 200, { results: found.map(([, each]) => each) })
}

export const measures =
  (way: object | null): Reply =>
  (response, asked) =>
    asked.path === '/v1/routing'
      ? json(response, 200, { results: way ? [{ ...IN_METRES, ...way }] : [] })
      : finds(response, asked)

export const fails =
  (statusCode: number): Reply =>
  (response) =>
    json(response, statusCode, { statusCode, error: 'Error', message: 'No.' })
