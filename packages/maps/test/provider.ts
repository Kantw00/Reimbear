import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export type Received = { method: string; path: string; headers: IncomingHttpHeaders; body: string }

/** What the provider does with one request. */
export type Reply = (response: ServerResponse) => void

export type Provider = { url: string; received: Received[]; close(): Promise<void> }

/** Starts a server on loopback that plays the provider and records what it is sent. */
export async function startProvider(reply: Reply): Promise<Provider> {
  const received: Received[] = []
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      const { method = '', url: path = '', headers } = request
      received.push({ method, path, headers, body: Buffer.concat(chunks).toString('utf8') })
      reply(response)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    received,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

export function json(body: unknown, status = 200): Reply {
  return (response) => {
    response.writeHead(status, { 'content-type': 'application/json' })
    response.end(JSON.stringify(body))
  }
}

/** An error as the specification of the provider has it: https://github.com/geoapify/geoapify-openapi-specs */
export const failure = (statusCode: number, message = 'No.'): Reply =>
  json({ statusCode, error: 'Error', message }, statusCode)

/** The office of the Swiss parliament, with the fields that the provider gives and that we do not read. */
export const PARLIAMENT = {
  datasource: { sourcename: 'openstreetmap', attribution: '© OpenStreetMap contributors' },
  country: 'Switzerland',
  country_code: 'ch',
  city: 'Bern',
  postcode: '3011',
  street: 'Bundesplatz',
  housenumber: '3',
  lat: 46.94657,
  lon: 7.44414,
  result_type: 'building',
  formatted: 'Bundesplatz 3, 3011 Bern, Switzerland',
  address_line1: 'Bundesplatz 3',
  address_line2: '3011 Bern, Switzerland',
  rank: { confidence: 1 },
}

/** The way of the example in the specification of the provider, without its steps and its points. */
export const WAY = {
  mode: 'drive',
  waypoints: [],
  units: 'metric',
  distance: 41763,
  distance_units: 'meters',
  time: 1943.02,
  legs: [],
  geometry: [[]],
}
