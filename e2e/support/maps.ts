import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

const FRANCE = { country: 'France', country_code: 'fr' }
const GERMANY = { country: 'Germany', country_code: 'de' }

/** Addresses of public places. Those in Germany are for the pictures of the documentation. */
export const PLACES = {
  bellecour: { street: '1 Place Bellecour', town: '69002 Lyon', ...FRANCE, lat: 45.7578, lon: 4.832 },
  grenette: { street: '1 Place Grenette', town: '38000 Grenoble', ...FRANCE, lat: 45.1906, lon: 5.7281 },
  hamburg: { street: 'Rathausmarkt 1', town: '20095 Hamburg', ...GERMANY, lat: 53.5505, lon: 9.9927 },
  luebeck: { street: 'Breite Straße 62', town: '23552 Lübeck', ...GERMANY, lat: 53.8669, lon: 10.6853 },
} as const
/** One way, in metres, as the provider gives it. The server rounds it to whole hundreds. */
const WAY_IN_FRANCE = { distance: 112_040, distance_units: 'meters', time: 4_300, toll: true }
const WAY_IN_GERMANY = { distance: 67_630, distance_units: 'meters', time: 3_240 }

const answerOf = ({ street, town, country, country_code, lat, lon }: (typeof PLACES)[keyof typeof PLACES]) => {
  const [postcode = '', city = ''] = town.split(' ')
  return {
    ...{ lat, lon, postcode, city, country, country_code, result_type: 'building' },
    ...{ formatted: `${street}, ${town}, ${country}`, address_line1: street, address_line2: `${town}, ${country}` },
  }
}

function send(response: ServerResponse, results: object[], asJson: boolean): void {
  const features = results.map((properties) => ({ type: 'Feature', properties }))
  response.writeHead(200, { 'content-type': 'application/json' })
  response.end(JSON.stringify(asJson ? { results } : { type: 'FeatureCollection', features }))
}

/**
 * Starts what stands in for Geoapify, with two of its services as its documentation describes them. It takes any key.
 * https://apidocs.geoapify.com/docs/geocoding/address-autocomplete/ and https://apidocs.geoapify.com/docs/routing/
 */
export async function startMaps(): Promise<{ url: string; stop(): Promise<void> }> {
  const server = createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url ?? '/', 'http://localhost')
    const asJson = searchParams.get('format') === 'json'
    if (pathname === '/v1/geocode/autocomplete') {
      const text = (searchParams.get('text') ?? '').toLowerCase()
      const found = Object.values(PLACES).filter(({ street, town }) =>
        `${street}, ${town}`.toLowerCase().includes(text),
      )
      return send(response, found.map(answerOf), asJson)
    }
    if (pathname === '/v1/routing') {
      const latitude = Number.parseFloat(searchParams.get('waypoints') ?? '')
      return send(response, [latitude > 50 ? WAY_IN_GERMANY : WAY_IN_FRANCE], asJson)
    }
    response.writeHead(404).end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    stop: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}
