import type { FastifyInstance } from 'fastify'
import { memberOf } from '../business/ids.ts'
import type { Deps } from '../deps.ts'
import { refusal } from '../errors.ts'
import { suggestPlaces } from './places.ts'
import { mapsOverview, removeKey, saveKey, testKey } from './settings.ts'
import { measureWay, type WayInput } from './ways.ts'

const text = { type: 'string' }
const integer = { type: 'integer' }
const flag = { type: 'boolean' }
const closed = (properties: Record<string, object>, required: readonly string[] = Object.keys(properties)) => ({
  type: 'object',
  additionalProperties: false,
  required,
  properties,
})
const answer = (properties: Record<string, object>, required: readonly string[] = Object.keys(properties)) => ({
  type: 'object',
  required,
  properties,
})

const state = { type: 'string', enum: ['off', 'untested', 'working', 'refused'] }
const newState = answer({ state })

const overview = answer(
  {
    on: flag,
    provider: { ...text, description: 'Who finds the addresses and measures the way' },
    state,
    keyOf: {
      ...text,
      enum: ['company', 'installation'],
      description: 'Who gives the key. A company neither sees nor changes the one of the installation',
    },
    keyEnd: { type: ['string', 'null'], description: 'The last characters of the key' },
    requestsToday: { ...integer, description: 'What the company asked the provider since midnight, in its country' },
    dailyRequests: {
      type: ['integer', 'null'],
      description: 'How much a company may ask in a day with the key of the installation. Null with a key of its own',
    },
  },
  ['on', 'provider'],
)

/** It is sent in a header, so it has no space. */
const key = { type: 'string', minLength: 20, maxLength: 200, pattern: '^[!-~]+$' }
/** What the server gave for a place. The client keeps it as it is: nobody else can make one. */
const place = { type: 'string', minLength: 1, maxLength: 2_000 }

const places = answer({
  places: {
    type: 'array',
    items: answer({
      place: { ...text, description: 'Stands for the place when a way is measured. It is good for a day' },
      text: { ...text, description: 'What to write in the field, such as `Bundesplatz 3, 3011 Bern`' },
      name: { ...text, description: 'Its first line, such as `Bundesplatz 3`' },
      detail: { ...text, description: 'Its second line, such as `3011 Bern, Switzerland`. It can be empty' },
    }),
  },
})
const placesBody = closed(
  {
    text: {
      type: 'string',
      maxLength: 200,
      description: 'What was typed. Without it, or below three characters, the places of the last trips of the person',
    },
    language: { type: 'string', enum: ['en', 'fr', 'de', 'it'] },
  },
  ['language'],
)

const wayBody = closed({
  from: place,
  to: place,
  vehicleKind: { type: 'string', enum: ['car', 'motorcycle', 'moped', 'bicycle'] },
})
const way = answer({
  id: { type: 'string', format: 'uuid', description: 'Given with the trip, as `measured.wayId`' },
  metres: { ...integer, description: 'One way, in whole hundreds of metres, by the usual road' },
  minutes: integer,
  from: text,
  to: text,
  hasFerry: flag,
  hasToll: flag,
})

/** Each change asks the provider something. */
const MANAGE = {
  access: 'settings.manage',
  rateLimit: { max: 10, windowSeconds: 600, counts: 'all' },
} as const
const NO_ANSWER = ['MAPS_DOWN', 'MAPS_LIMIT']

/** Adds the routes of the service that finds addresses and measures the distance of trips. */
export async function mapsRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  settingsRoutes(app, deps)
  tripRoutes(app, deps)
}

function settingsRoutes(app: FastifyInstance, deps: Deps): void {
  app.get(
    '/api/maps',
    {
      config: { access: 'member' },
      schema: {
        summary: 'Tells whether the distance of trips is measured, and by whom',
        description: 'The settings and the use are for administrators and accountants.',
        response: { 200: overview },
      },
    },
    async (request) => mapsOverview(deps, memberOf(request)),
  )

  app.put<{ Body: { key: string } }>(
    '/api/maps/key',
    {
      config: MANAGE,
      schema: {
        summary: 'Gives the key that addresses are found and distances measured with',
        description: 'With `MAPS_DOWN` the key is kept, and is used once a test of it succeeds.',
        body: closed({ key }),
        response: {
          200: newState,
          403: refusal('FORBIDDEN'),
          409: refusal('MAPS_KEY_OF_INSTALLATION'),
          422: refusal('MAPS_KEY_REFUSED', ...NO_ANSWER),
          429: refusal('RATE_LIMITED'),
        },
      },
    },
    async (request) => ({ state: await saveKey(deps, memberOf(request), request.body.key) }),
  )

  app.post(
    '/api/maps/test',
    {
      config: MANAGE,
      schema: {
        summary: 'Tests the key again, which starts the measuring when it works',
        response: {
          200: newState,
          403: refusal('FORBIDDEN'),
          409: refusal('MAPS_KEY_MISSING', 'MAPS_KEY_OF_INSTALLATION', 'CHANGED_MEANWHILE'),
          422: refusal('MAPS_KEY_REFUSED', ...NO_ANSWER),
          429: refusal('RATE_LIMITED'),
        },
      },
    },
    async (request) => ({ state: await testKey(deps, memberOf(request)) }),
  )

  app.delete(
    '/api/maps/key',
    {
      config: MANAGE,
      schema: {
        summary: 'Removes the key: distances are typed by hand again',
        response: {
          200: newState,
          403: refusal('FORBIDDEN'),
          409: refusal('MAPS_KEY_OF_INSTALLATION'),
          429: refusal('RATE_LIMITED'),
        },
      },
    },
    async (request) => ({ state: await removeKey(deps, memberOf(request)) }),
  )
}

function tripRoutes(app: FastifyInstance, deps: Deps): void {
  // What is typed can be somebody's home. In a query, it would be in the log of any proxy before the server.
  app.post<{ Body: { text?: string; language: 'en' | 'fr' | 'de' | 'it' } }>(
    '/api/mileage/places',
    {
      config: { access: 'expense.create' },
      schema: {
        summary: 'Proposes the places that a text can mean, the best first',
        body: placesBody,
        response: {
          200: places,
          409: refusal('MAPS_OFF'),
          422: refusal('MAPS_LIMIT'),
          429: refusal('RATE_LIMITED'),
          503: refusal('MAPS_DOWN'),
        },
      },
    },
    async (request) => ({ places: await suggestPlaces(deps, memberOf(request), request.body) }),
  )

  app.post<{ Body: WayInput }>(
    '/api/mileage/ways',
    {
      config: { access: 'expense.create' },
      schema: {
        summary: 'Measures the usual way between two places that were proposed',
        body: wayBody,
        response: {
          200: way,
          409: refusal('MAPS_OFF'),
          422: refusal('UNKNOWN_PLACE', 'NO_WAY', 'MAPS_LIMIT'),
          429: refusal('RATE_LIMITED'),
          503: refusal('MAPS_DOWN'),
        },
      },
    },
    async (request) => measureWay(deps, memberOf(request), request.body),
  )
}
