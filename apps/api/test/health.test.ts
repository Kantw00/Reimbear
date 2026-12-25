import type { FastifyInstance } from 'fastify'
import { expect, onTestFinished, test } from 'vitest'
import { loadConfig } from '../src/config.ts'
import { buildServer } from '../src/server.ts'
import { quiet } from './valid-env.ts'

/** Builds a server that is closed when the current test ends. */
async function start(env: NodeJS.ProcessEnv = quiet): Promise<FastifyInstance> {
  const app = await buildServer(loadConfig(env))
  onTestFinished(() => app.close())
  return app
}

test('health and OpenAPI respond', async () => {
  const app = await start()
  expect((await app.inject('/api/health')).json()).toEqual({ status: 'ok' })
  expect((await app.inject('/api/openapi.json')).json().openapi).toMatch(/^3\.1/)
})

test('the OpenAPI document describes the API at its public URL', async () => {
  const app = await start()
  const document = (await app.inject('/api/openapi.json')).json()
  expect(document.servers).toEqual([{ url: 'https://reimbear.example' }])
  expect(Object.keys(document.paths)).toEqual(['/api/health'])
  const response = document.paths['/api/health'].get.responses['200']
  expect(response.description).toBe('The server is running')
  expect(response.content['application/json'].schema).toMatchObject({
    type: 'object',
    required: ['status'],
    properties: { status: { type: 'string', enum: ['ok'] } },
  })
})

const MARKER = 'connect failed for postgres://reimbear_app:app-password@db.internal/reimbear'

/** An error that carries an HTTP status, as HTTP libraries and Fastify itself throw them. */
function errorWithStatus(statusCode: number, message: string): Error {
  return Object.assign(new Error(message), { statusCode })
}

test('answers an unexpected error with 500 and none of its detail', async () => {
  const app = await start()
  app.get('/throws', async () => {
    throw new Error(MARKER)
  })
  const response = await app.inject('/throws')
  expect(response.statusCode).toBe(500)
  expect(response.body).not.toContain(MARKER)
  expect(response.json()).toEqual({
    statusCode: 500,
    error: 'Internal Server Error',
    message: 'The server could not complete the request',
    requestId: expect.any(String),
  })
})

test('hides the detail of an error whatever is thrown', async () => {
  const app = await start()
  const thrown: unknown[] = [
    Object.assign(new Error(MARKER), { code: MARKER, headers: { 'x-detail': MARKER } }),
    errorWithStatus(200, MARKER),
    errorWithStatus(404.5, MARKER),
    errorWithStatus(600, MARKER),
    { statusCode: 400, message: MARKER },
    MARKER,
    null,
  ]
  thrown.forEach((value, index) => {
    app.get(`/throws/${index}`, async () => {
      throw value
    })
  })
  for (const index of thrown.keys()) {
    const response = await app.inject(`/throws/${index}`)
    expect(response.statusCode).toBe(500)
    expect(response.payload + JSON.stringify(response.headers)).not.toContain(MARKER)
    expect(response.json().message).toBe('The server could not complete the request')
  }
})

test('hides the detail of an error thrown after the route chose a client error status', async () => {
  const app = await start()
  app.get('/throws', async (_request, reply) => {
    reply.code(400)
    throw new Error(MARKER)
  })
  const response = await app.inject('/throws')
  expect(response.statusCode).toBe(500)
  expect(response.body).not.toContain(MARKER)
})

test('keeps the status of a server error that names one, without its detail', async () => {
  const app = await start()
  app.get('/unavailable', async () => {
    throw Object.assign(errorWithStatus(503, MARKER), { headers: { 'x-detail': MARKER } })
  })
  const response = await app.inject('/unavailable')
  expect(response.statusCode).toBe(503)
  expect(response.payload + JSON.stringify(response.headers)).not.toContain(MARKER)
  expect(response.json()).toEqual({
    statusCode: 503,
    error: 'Service Unavailable',
    message: 'The server could not complete the request',
    requestId: expect.any(String),
  })
})

test('hides the detail of an error thrown by a plugin registered later', async () => {
  const app = await start()
  await app.register(async (plugin) => {
    plugin.get('/plugin/throws', async () => {
      throw new Error(MARKER)
    })
  })
  const response = await app.inject('/plugin/throws')
  expect(response.statusCode).toBe(500)
  expect(response.body).not.toContain(MARKER)
})

test('keeps the detail of a validation error', async () => {
  const app = await start()
  app.get(
    '/validated',
    {
      schema: {
        querystring: { type: 'object', required: ['limit'], properties: { limit: { type: 'integer' } } },
      },
    },
    async () => ({}),
  )
  const response = await app.inject('/validated?limit=many')
  expect(response.statusCode).toBe(400)
  expect(response.json()).toEqual({
    statusCode: 400,
    code: 'FST_ERR_VALIDATION',
    error: 'Bad Request',
    message: 'querystring/limit must be integer',
  })
})

test('keeps the detail and the headers of a client error', async () => {
  const app = await start()
  app.get('/missing', async () => {
    throw errorWithStatus(404, 'This report does not exist')
  })
  app.get('/limited', async () => {
    throw Object.assign(errorWithStatus(429, 'Too many attempts'), { headers: { 'retry-after': '60' } })
  })
  const missing = await app.inject('/missing')
  expect(missing.statusCode).toBe(404)
  expect(missing.json()).toEqual({ statusCode: 404, error: 'Not Found', message: 'This report does not exist' })
  const limited = await app.inject('/limited')
  expect(limited.statusCode).toBe(429)
  expect(limited.headers['retry-after']).toBe('60')
  expect(limited.json().message).toBe('Too many attempts')
})

test('answers an unknown route with 404', async () => {
  const app = await start()
  const response = await app.inject('/api/unknown')
  expect(response.statusCode).toBe(404)
  expect(response.json()).toMatchObject({ statusCode: 404, error: 'Not Found' })
})

/** The address that the server takes as the client's, for a request that arrives from `remoteAddress`. */
async function clientAddress(env: NodeJS.ProcessEnv, remoteAddress: string, forwardedFor: string): Promise<string> {
  const app = await start(env)
  app.get('/address', async (request) => ({ address: request.ip }))
  const response = await app.inject({ url: '/address', remoteAddress, headers: { 'x-forwarded-for': forwardedFor } })
  return response.json().address
}

const behindProxy = { ...quiet, TRUSTED_PROXIES: '10.0.0.0/8' }

test('takes the client address from X-Forwarded-For when a trusted proxy sends the request', async () => {
  expect(await clientAddress(behindProxy, '10.1.2.3', '203.0.113.9')).toBe('203.0.113.9')
})

test('keeps the address that the trusted proxy saw, whatever the client put in X-Forwarded-For', async () => {
  expect(await clientAddress(behindProxy, '10.1.2.3', '198.51.100.7, 203.0.113.9')).toBe('203.0.113.9')
})

test('ignores X-Forwarded-For when the request does not come from a trusted proxy', async () => {
  expect(await clientAddress(behindProxy, '192.0.2.1', '203.0.113.9')).toBe('192.0.2.1')
})

test.each(['10.1.2.3', '10.1.2.3/32', '0.0.0.0/1', '::ffff:10.1.2.3', '::ffff:10.1.2.3/128'])(
  'trusts a proxy named as %s',
  async (proxy) => {
    expect(await clientAddress({ ...quiet, TRUSTED_PROXIES: proxy }, '10.1.2.3', '203.0.113.9')).toBe('203.0.113.9')
  },
)

test('ignores X-Forwarded-For when no proxy is trusted', async () => {
  expect(await clientAddress(quiet, '10.1.2.3', '203.0.113.9')).toBe('10.1.2.3')
})
