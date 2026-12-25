import { expect, test } from 'vitest'
import { loadConfig } from '../src/config.ts'
import { buildServer } from '../src/server.ts'
import { valid } from './valid-env.ts'

test('health and OpenAPI respond', async () => {
  const app = await buildServer(loadConfig(valid))
  expect((await app.inject('/api/health')).json()).toEqual({ status: 'ok' })
  expect((await app.inject('/api/openapi.json')).json().openapi).toMatch(/^3\.1/)
})

test('the OpenAPI document describes the API at its public URL', async () => {
  const app = await buildServer(loadConfig(valid))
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
  const app = await buildServer(loadConfig(valid))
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
  })
})

test('hides the detail of an error whatever is thrown', async () => {
  const app = await buildServer(loadConfig(valid))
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
  const app = await buildServer(loadConfig(valid))
  app.get('/throws', async (_request, reply) => {
    reply.code(400)
    throw new Error(MARKER)
  })
  const response = await app.inject('/throws')
  expect(response.statusCode).toBe(500)
  expect(response.body).not.toContain(MARKER)
})

test('keeps the status of a server error that names one, without its detail', async () => {
  const app = await buildServer(loadConfig(valid))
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
  })
})

test('hides the detail of an error thrown by a plugin registered later', async () => {
  const app = await buildServer(loadConfig(valid))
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
  const app = await buildServer(loadConfig(valid))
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
  const app = await buildServer(loadConfig(valid))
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
  const app = await buildServer(loadConfig(valid))
  const response = await app.inject('/api/unknown')
  expect(response.statusCode).toBe(404)
  expect(response.json()).toMatchObject({ statusCode: 404, error: 'Not Found' })
})
