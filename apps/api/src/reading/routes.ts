import type { FastifyInstance } from 'fastify'
import { memberOf } from '../business/ids.ts'
import type { Deps } from '../deps.ts'
import { refusal } from '../errors.ts'
import { runReading } from './run.ts'
import { changeLimits, type Limits, markSeen, readingOverview, removeKey, saveKey, testKey } from './service.ts'

const text = { type: 'string' }
const integer = { type: 'integer' }
const closed = (properties: Record<string, object>, required: readonly string[]) => ({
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

const state = { type: 'string', enum: ['off', 'untested', 'working', 'refused', 'no-credit'] }
const newState = answer({ state })

const overview = answer(
  {
    on: { type: 'boolean' },
    provider: { ...text, description: 'Who receives the images' },
    state,
    keyOf: {
      ...text,
      enum: ['company', 'installation'],
      description: 'Who gives the key. A company neither sees nor changes the one of the installation',
    },
    keyEnd: { type: ['string', 'null'], description: 'The last characters of the key' },
    monthlyTokenLimit: integer,
    dailyPerPerson: integer,
    months: {
      type: 'array',
      items: answer({
        month: text,
        read: integer,
        failed: integer,
        inputTokens: integer,
        outputTokens: integer,
        estimatedDollars: { ...text, description: 'A decimal number' },
      }),
    },
  },
  ['on', 'provider'],
)

/** It is sent in a header, so it has no space. */
const key = { type: 'string', minLength: 20, maxLength: 500, pattern: '^[!-~]+$' }

/** Each change can ask the provider something, or send the receipts elsewhere. */
const MANAGE = {
  access: 'settings.manage',
  rateLimit: { max: 10, windowSeconds: 600, counts: 'all' },
} as const
const OF_KEY = ['KEY_REFUSED', 'NO_CREDIT', 'PROVIDER_DOWN']

/** Adds the routes of the reading of receipts, and names what reads them. */
export async function readingRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  deps.outbox.handleJob('reading.run', (job, attempt) => runReading(deps, job, attempt))

  app.get(
    '/api/reading',
    {
      config: { access: 'member' },
      schema: {
        summary: 'Tells whether receipts are read, and by whom',
        description: 'The settings and the use are for administrators and accountants.',
        response: { 200: overview },
      },
    },
    async (request) => readingOverview(deps, memberOf(request)),
  )

  app.put<{ Body: { key: string } }>(
    '/api/reading/key',
    {
      config: MANAGE,
      schema: {
        summary: 'Gives the key that receipts are read with',
        description: 'With `PROVIDER_DOWN` the key is kept, and receipts are read once a test of it succeeds.',
        body: closed({ key }, ['key']),
        response: {
          200: newState,
          403: refusal('FORBIDDEN'),
          409: refusal('READING_KEY_OF_INSTALLATION'),
          422: refusal(...OF_KEY),
          429: refusal('RATE_LIMITED'),
        },
      },
    },
    async (request) => ({ state: await saveKey(deps, memberOf(request), request.body.key) }),
  )

  app.post(
    '/api/reading/test',
    {
      config: MANAGE,
      schema: {
        summary: 'Tests the key again, which starts the reading when it works',
        response: {
          200: newState,
          403: refusal('FORBIDDEN'),
          409: refusal('READING_KEY_MISSING', 'READING_KEY_OF_INSTALLATION', 'CHANGED_MEANWHILE'),
          422: refusal(...OF_KEY),
          429: refusal('RATE_LIMITED'),
        },
      },
    },
    async (request) => ({ state: await testKey(deps, memberOf(request)) }),
  )

  app.delete(
    '/api/reading/key',
    {
      config: MANAGE,
      schema: {
        summary: 'Removes the key: receipts are no longer read',
        response: {
          200: newState,
          403: refusal('FORBIDDEN'),
          409: refusal('READING_KEY_OF_INSTALLATION'),
          429: refusal('RATE_LIMITED'),
        },
      },
    },
    async (request) => ({ state: await removeKey(deps, memberOf(request)) }),
  )

  app.patch<{ Body: Partial<Limits> }>(
    '/api/reading',
    {
      config: MANAGE,
      schema: {
        summary: 'Sets how much may be read: tokens in a month, and receipts of one person in a day',
        body: closed(
          {
            monthlyTokenLimit: { type: 'integer', minimum: 0, maximum: 1_000_000_000_000 },
            dailyPerPerson: { type: 'integer', minimum: 0, maximum: 10_000 },
          },
          [],
        ),
        response: {
          200: newState,
          403: refusal('FORBIDDEN'),
          409: refusal('READING_KEY_OF_INSTALLATION'),
          429: refusal('RATE_LIMITED'),
        },
      },
    },
    async (request) => ({ state: await changeLimits(deps, memberOf(request), request.body) }),
  )

  app.post(
    '/api/reading/seen',
    {
      config: { access: 'expense.create' },
      schema: {
        summary: 'Says that the caller was told who receives the images of their receipts',
        response: { 204: { description: 'Their receipts can be read from now on', type: 'null' } },
      },
    },
    async (request, reply) => {
      await markSeen(deps, memberOf(request))
      return reply.code(204).send()
    },
  )
}
