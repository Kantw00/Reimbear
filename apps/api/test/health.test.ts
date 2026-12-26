import { type AddressInfo, connect } from 'node:net'
import type { FastifyInstance } from 'fastify'
import { expect, onTestFinished, test } from 'vitest'
import { loadConfig } from '../src/config.ts'
import { ApiError } from '../src/errors.ts'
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
  expect(Object.keys(document.paths)).toContain('/api/health')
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
  app.get('/throws', { config: { access: 'public' } }, async () => {
    throw new Error(MARKER)
  })
  const response = await app.inject('/throws')
  expect(response.statusCode).toBe(500)
  expect(response.body).not.toContain(MARKER)
  expect(response.json()).toEqual({
    statusCode: 500,
    code: 'SERVER_ERROR',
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
    app.get(`/throws/${index}`, { config: { access: 'public' } }, async () => {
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
  app.get('/throws', { config: { access: 'public' } }, async (_request, reply) => {
    reply.code(400)
    throw new Error(MARKER)
  })
  const response = await app.inject('/throws')
  expect(response.statusCode).toBe(500)
  expect(response.body).not.toContain(MARKER)
})

test('answers 500 for an error that names a status, and keeps the status and the code of a refusal', async () => {
  const app = await start()
  const thrown = [
    Object.assign(new Error(MARKER), { status: 401 }),
    errorWithStatus(404, MARKER),
    errorWithStatus(503, MARKER),
  ]
  thrown.forEach((error, index) => {
    app.get(`/throws/${index}`, { config: { access: 'public' } }, async () => {
      throw error
    })
  })
  app.get('/refuses', { config: { access: 'public' } }, async () => {
    throw new ApiError(409, 'LAST_ADMIN')
  })
  for (const index of thrown.keys()) {
    const response = await app.inject(`/throws/${index}`)
    expect(response.statusCode).toBe(500)
    expect(response.body).not.toContain(MARKER)
  }
  const refused = await app.inject('/refuses')
  expect([refused.statusCode, refused.json()]).toEqual([409, { code: 'LAST_ADMIN' }])
})

test('hides the detail of an error thrown by a plugin registered later', async () => {
  const app = await start()
  await app.register(async (plugin) => {
    plugin.get('/plugin/throws', { config: { access: 'public' } }, async () => {
      throw new Error(MARKER)
    })
  })
  const response = await app.inject('/plugin/throws')
  expect(response.statusCode).toBe(500)
  expect(response.body).not.toContain(MARKER)
})

test('leaves the detail of a validation error out of the answer', async () => {
  const app = await start()
  app.get(
    '/validated',
    {
      config: { access: 'public' },
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          required: ['limit'],
          properties: { limit: { type: 'integer' } },
        },
      },
    },
    async () => ({}),
  )
  const response = await app.inject('/validated?limit=many')
  expect(response.statusCode).toBe(400)
  expect(response.json()).toEqual({ code: 'INVALID_REQUEST' })
})

test('answers an unknown route with 404', async () => {
  const app = await start()
  const response = await app.inject('/api/unknown')
  expect(response.statusCode).toBe(404)
  expect(response.json()).toEqual({ code: 'NOT_FOUND' })
})

test('answers HEAD with 404, also on the address of a GET', async () => {
  const app = await start()
  const get = await app.inject('/api/health')
  const head = await app.inject({ method: 'HEAD', url: '/api/health' })
  expect([get.statusCode, head.statusCode]).toEqual([200, 404])
  // The answer to a HEAD has no body. Its length is that of the refusal.
  expect(head.headers['content-length']).toBe(String(JSON.stringify({ code: 'NOT_FOUND' }).length))
})

test.each([
  ['an address that cannot be decoded', '/api/%zz'],
  ['an address that cannot be decoded, written in another way', '/%61pi/%zz'],
  ['a parameter that is too long', `/api/things/${'x'.repeat(101)}`],
  ['a parameter that is too long, in an address written in another way', `/%61pi/things/${'x'.repeat(101)}`],
])('no cache keeps the refusal of %s', async (_name, url) => {
  const app = await start()
  app.get('/api/things/:id', { config: { access: 'public' } }, async () => ({}))
  const response = await app.inject(url)
  expect([response.statusCode, response.json()]).toEqual([400, { code: 'INVALID_REQUEST' }])
  expect(response.headers['cache-control']).toBe('no-store')
})

/** Sends the text of a request to a server that listens, and reads all that it answers before the connection ends. */
function exchange(app: FastifyInstance, ...lines: string[]): Promise<string> {
  const { port } = app.server.address() as AddressInfo
  return new Promise((resolve, reject) => {
    let answer = ''
    const socket = connect(port, '127.0.0.1', () => socket.write(`${lines.join('\r\n')}\r\n\r\n`))
    socket.setEncoding('utf8')
    socket.on('data', (chunk) => {
      answer += chunk
    })
    socket.on('error', reject)
    socket.on('close', () => resolve(answer))
  })
}

test.each([
  ['an unknown method', 400, ['BREW /api/health HTTP/1.1', 'Host: localhost']],
  ['a method that no route has', 404, ['PROPFIND /api/health HTTP/1.1', 'Host: localhost', 'Connection: close']],
  ['a request without a host', 400, ['GET /api/health HTTP/1.1']],
  [
    'headers that are too large',
    431,
    ['GET /api/health HTTP/1.1', 'Host: localhost', `X-Large: ${'x'.repeat(20_000)}`],
  ],
  [
    'an expectation that the server does not know',
    417,
    ['GET /api/health HTTP/1.1', 'Host: localhost', 'Connection: close', 'Expect: tea'],
  ],
])('no cache keeps the answer to %s', async (_name, status, lines) => {
  const app = await start()
  await app.listen({ host: '127.0.0.1', port: 0 })
  const answer = await exchange(app, ...lines)
  expect(answer).toContain(`HTTP/1.1 ${status} `)
  expect(answer.toLowerCase()).toContain('\r\ncache-control: no-store\r\n')
})

test('a request that cannot be read is refused with a code', async () => {
  const app = await start()
  await app.listen({ host: '127.0.0.1', port: 0 })
  const [, body] = (await exchange(app, 'BREW /api/health HTTP/1.1', 'Host: localhost')).split('\r\n\r\n')
  expect(JSON.parse(body ?? '')).toEqual({ code: 'INVALID_REQUEST' })
})

test('no cache keeps the answer of a server that is closing', async () => {
  const app = await start()
  let answer = ''
  app.addHook('preClose', async () => {
    answer = await exchange(app, 'GET /api/health HTTP/1.1', 'Host: localhost', 'Connection: close')
  })
  await app.listen({ host: '127.0.0.1', port: 0 })
  await app.close()
  expect(answer).toContain('HTTP/1.1 503 ')
  expect(answer.toLowerCase()).toContain('\r\ncache-control: no-store\r\n')
})

/** The address that the server takes as the client's, for a request that arrives from `remoteAddress`. */
async function clientAddress(env: NodeJS.ProcessEnv, remoteAddress: string, forwardedFor: string): Promise<string> {
  const app = await start(env)
  app.get('/address', { config: { access: 'public' } }, async (request) => ({ address: request.ip }))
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
