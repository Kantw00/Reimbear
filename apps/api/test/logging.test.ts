import { Writable } from 'node:stream'
import type { FastifyInstance } from 'fastify'
import { expect, onTestFinished, test, vi } from 'vitest'
import { loadConfig } from '../src/config.ts'
import { RequestLogController } from '../src/logging.ts'
import { buildServer } from '../src/server.ts'
import { valid } from './valid-env.ts'

type Line = Record<string, unknown>

type Started = {
  app: FastifyInstance
  /** Everything written to the log so far. */
  text: () => string
  /** The log so far, one parsed object per line. */
  lines: () => Line[]
}

/** The most talkative level, so that a test sees everything the server can write. */
const talkative = { ...valid, LOG_LEVEL: 'trace' }

/** Builds a server that writes its log to memory and is closed when the current test ends. */
async function start(env: NodeJS.ProcessEnv = talkative): Promise<Started> {
  const chunks: string[] = []
  const logStream = new Writable({
    write(chunk, _encoding, done) {
      chunks.push(String(chunk))
      done()
    },
  })
  const app = await buildServer(loadConfig(env), { logStream })
  onTestFinished(() => app.close())
  const text = () => chunks.join('')
  const lines = () =>
    text()
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as Line)
  return { app, text, lines }
}

const QUERY_SECRET = 'SECRET-IN-QUERY'
const COOKIE = 'session=SECRET-IN-COOKIE'
const AUTHORIZATION = 'Bearer SECRET-IN-AUTHORIZATION'
const SET_COOKIE = 'session=SECRET-IN-SET-COOKIE'
const MARKER = 'connect failed for postgres://reimbear_app:app-password@db.internal/reimbear'

/** The one line of a request that finished, with the given values. */
function completed(values: { method?: string; route: string; statusCode: number }): Line {
  return {
    level: 30,
    time: expect.any(Number),
    requestId: expect.any(String),
    method: 'GET',
    durationMs: expect.any(Number),
    msg: 'Request completed',
    ...values,
  }
}

test('writes one line for a finished request: its id, method, route, status and duration, and nothing else', async () => {
  const { app, lines } = await start()
  await app.inject('/api/health')
  expect(lines()).toEqual([completed({ route: '/api/health', statusCode: 200 })])
  expect(lines()[0]?.durationMs).toBeGreaterThanOrEqual(0)
})

test('leaves no query string, cookie or authorization header in the log', async () => {
  const { app, text, lines } = await start()
  const response = await app.inject({
    url: `/api/health?token=${QUERY_SECRET}`,
    headers: { cookie: COOKIE, authorization: AUTHORIZATION },
  })
  expect(response.statusCode).toBe(200)
  expect(lines()).toEqual([completed({ route: '/api/health', statusCode: 200 })])
  for (const secret of [QUERY_SECRET, COOKIE, AUTHORIZATION]) expect(text()).not.toContain(secret)
})

test('logs the pattern of the route, never the URL that matched it', async () => {
  const { app, text, lines } = await start()
  app.post('/api/reports/:reportId/lines', async () => ({}))
  await app.inject({ method: 'POST', url: `/api/reports/8f14e45f/lines?token=${QUERY_SECRET}` })
  expect(lines()).toEqual([completed({ method: 'POST', route: '/api/reports/:reportId/lines', statusCode: 200 })])
  expect(text()).not.toContain('8f14e45f')
  expect(text()).not.toContain(QUERY_SECRET)
})

test('logs a request that matched no route as unmatched', async () => {
  const { app, text, lines } = await start()
  const response = await app.inject(`/api/unknown?token=${QUERY_SECRET}`)
  expect(response.statusCode).toBe(404)
  expect(lines()).toEqual([completed({ route: 'unmatched', statusCode: 404 })])
  expect(text()).not.toContain('/api/unknown')
  expect(text()).not.toContain(QUERY_SECRET)
})

test('logs a request whose URL cannot be decoded as unmatched', async () => {
  const { app, text, lines } = await start()
  const response = await app.inject(`/api/%zz?token=${QUERY_SECRET}`)
  expect(response.statusCode).toBe(400)
  expect(response.json()).toMatchObject({ statusCode: 400, code: 'FST_ERR_BAD_URL', error: 'Bad Request' })
  expect(lines()).toEqual([completed({ route: 'unmatched', statusCode: 400 })])
  expect(text()).not.toContain(QUERY_SECRET)
})

test('gives each request an id of its own, which no request of another server has either', async () => {
  const ids: unknown[] = []
  for (const requests of [2, 1]) {
    const { app, lines } = await start()
    for (let request = 0; request < requests; request++) await app.inject('/api/health')
    ids.push(...lines().map((line) => line.requestId))
  }
  expect(ids).toHaveLength(3)
  expect(new Set(ids).size).toBe(3)
})

test('logs a server error once, with its stack and the request id that the client receives', async () => {
  const { app, text, lines } = await start()
  app.get('/throws', async () => {
    throw new Error(MARKER)
  })
  const response = await app.inject(`/throws?token=${QUERY_SECRET}`)
  const [failure, request, ...others] = lines()
  expect(others).toEqual([])
  expect(failure).toEqual({
    level: 50,
    time: expect.any(Number),
    requestId: expect.any(String),
    err: {
      type: 'Error',
      message: MARKER,
      stack: expect.stringMatching(/^Error: connect failed.*\n {4}at .*logging\.test\.ts/),
    },
    msg: 'The request failed',
  })
  expect(request).toEqual({ ...completed({ route: '/throws', statusCode: 500 }), requestId: failure?.requestId })
  expect(response.json()).toEqual({
    statusCode: 500,
    error: 'Internal Server Error',
    message: 'The server could not complete the request',
    requestId: failure?.requestId,
  })
  expect(text()).not.toContain(QUERY_SECRET)
})

test('logs the code and the cause of a server error', async () => {
  const { app, lines } = await start()
  app.get('/throws', async () => {
    const refusal = Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505' })
    throw new Error('Failed query', { cause: refusal })
  })
  await app.inject('/throws')
  expect(lines()[0]).toMatchObject({
    err: {
      type: 'Error',
      message: 'Failed query',
      stack: expect.stringContaining('Error: Failed query'),
      cause: {
        type: 'Error',
        message: 'duplicate key value violates unique constraint',
        code: '23505',
        stack: expect.stringContaining('Error: duplicate key'),
      },
    },
  })
})

test('stops following the causes of an error that is its own cause', async () => {
  const { app, lines } = await start()
  app.get('/throws', async () => {
    const error = new Error('A failure that caused itself')
    error.cause = error
    throw error
  })
  const response = await app.inject('/throws')
  expect(response.statusCode).toBe(500)
  let record = lines()[0]?.err as { message: string; cause?: unknown } | undefined
  let causes = 0
  while (record?.cause !== undefined) {
    record = record.cause as { message: string; cause?: unknown }
    causes += 1
  }
  expect(causes).toBe(5)
  expect(record?.message).toBe('A failure that caused itself')
})

test('logs a thrown value that is not an error', async () => {
  const { app, text, lines } = await start()
  app.get('/throws/text', async () => {
    throw 'out of disk space'
  })
  app.get('/throws/object', async () => {
    throw { headers: { 'set-cookie': SET_COOKIE } }
  })
  await app.inject('/throws/text')
  await app.inject('/throws/object')
  const errors = lines().filter((line) => line.level === 50)
  expect(errors.map((line) => line.err)).toEqual([
    { type: 'string', message: 'out of disk space' },
    { type: 'object', message: 'A value that is not an error' },
  ])
  expect(text()).not.toContain(SET_COOKIE)
})

test('logs a server error that the error handler itself fails on', async () => {
  const { app, lines } = await start()
  app.get('/throws', async () => {
    throw Object.defineProperty(new Error(MARKER), 'statusCode', {
      get() {
        throw new Error('The status cannot be read')
      },
    })
  })
  const response = await app.inject('/throws')
  expect(response.statusCode).toBe(500)
  expect(lines()).toMatchObject([
    { level: 50, err: { message: 'The status cannot be read' }, msg: 'The request failed' },
    completed({ route: '/throws', statusCode: 500 }),
  ])
})

test('keeps what an error carries besides its message, code, stack and cause out of the log', async () => {
  const { app, text, lines } = await start()
  app.get('/throws', async () => {
    throw Object.assign(new Error('The identity provider refused the request'), {
      headers: { 'set-cookie': SET_COOKIE },
      config: { headers: { Authorization: AUTHORIZATION } },
      request: { headers: { cookie: COOKIE }, url: `https://sso.example/token?code=${QUERY_SECRET}` },
    })
  })
  await app.inject('/throws')
  expect(lines()[0]).toMatchObject({ level: 50, err: { message: 'The identity provider refused the request' } })
  for (const secret of [SET_COOKIE, AUTHORIZATION, COOKIE, QUERY_SECRET]) expect(text()).not.toContain(secret)
})

test('logs a client error as its request line only', async () => {
  const { app, lines } = await start()
  app.get('/missing', async () => {
    throw Object.assign(new Error('This report does not exist'), { statusCode: 404 })
  })
  app.get(
    '/validated',
    { schema: { querystring: { type: 'object', required: ['limit'], properties: { limit: { type: 'integer' } } } } },
    async () => ({}),
  )
  await app.inject('/missing')
  await app.inject('/validated?limit=many')
  expect(lines()).toEqual([
    completed({ route: '/missing', statusCode: 404 }),
    completed({ route: '/validated', statusCode: 400 }),
  ])
})

test('redacts the authorization, cookie and set-cookie headers from anything that is logged', async () => {
  const { app, text, lines } = await start()
  app.get('/logs-headers', async (request, reply) => {
    reply.header('set-cookie', SET_COOKIE)
    request.log.info({ headers: request.headers }, 'Request headers')
    request.log.info({ incoming: { headers: request.headers }, outgoing: { headers: reply.getHeaders() } }, 'Both')
    return {}
  })
  await app.inject({ url: '/logs-headers', headers: { cookie: COOKIE, authorization: AUTHORIZATION } })
  const [requestHeaders, both] = lines()
  expect(requestHeaders?.headers).toMatchObject({
    authorization: '[redacted]',
    cookie: '[redacted]',
    'user-agent': 'lightMyRequest',
  })
  expect(both).toMatchObject({
    incoming: { headers: { authorization: '[redacted]', cookie: '[redacted]' } },
    outgoing: { headers: { 'set-cookie': '[redacted]' } },
  })
  for (const secret of [COOKIE, AUTHORIZATION, SET_COOKIE]) expect(text()).not.toContain(secret)
})

test('logs a request object as its method and route, without its URL', async () => {
  const { app, text, lines } = await start()
  app.get('/api/reports/:reportId', async (request) => {
    request.log.info({ req: request }, 'Looking for the report')
    return {}
  })
  await app.inject(`/api/reports/8f14e45f?token=${QUERY_SECRET}`)
  expect(lines()[0]).toMatchObject({ req: { method: 'GET', route: '/api/reports/:reportId' } })
  expect(text()).not.toContain('8f14e45f')
  expect(text()).not.toContain(QUERY_SECRET)
})

test('logs the request that Node made as its method, without its URL', async () => {
  const { app, text, lines } = await start()
  app.get('/api/reports/:reportId', async (request) => {
    request.log.info({ req: request.raw }, 'Looking for the report')
    return {}
  })
  await app.inject(`/api/reports/8f14e45f?token=${QUERY_SECRET}`)
  expect(lines()[0]).toMatchObject({ req: { method: 'GET', route: 'unmatched' } })
  expect(text()).not.toContain('8f14e45f')
  expect(text()).not.toContain(QUERY_SECRET)
})

test('keeps the URL out of the warning about a reply that is sent twice', async () => {
  const { app, text, lines } = await start()
  app.get('/twice', (_request, reply) => {
    reply.send({ attempt: 1 })
    reply.send({ attempt: 2 })
  })
  await app.inject(`/twice?token=${QUERY_SECRET}`)
  const warnings = lines().filter((line) => line.level === 40)
  expect(warnings).toMatchObject([{ req: { method: 'GET', route: '/twice' }, msg: 'A reply was sent more than once' }])
  expect(text()).not.toContain(QUERY_SECRET)
})

test('keeps the URL out of the warning about headers that were already sent', async () => {
  const { app, text, lines } = await start()
  // Fastify writes this warning just before the request fails in a way that no test can let happen, so the
  // warning is asked for directly, with a real request.
  app.get('/early', async (request, reply) => {
    new RequestLogController().headersAlreadySent(new Error('Headers were already sent'), request, reply)
    return {}
  })
  await app.inject(`/early?token=${QUERY_SECRET}`)
  const warnings = lines().filter((line) => line.level === 40)
  expect(warnings).toMatchObject([
    { req: { method: 'GET', route: '/early' }, msg: 'The headers of the reply were already sent' },
  ])
  expect(text()).not.toContain(QUERY_SECRET)
})

test('logs the failure of a response beside its request line', async () => {
  const { app, lines } = await start()
  app.get('/after', { onResponse: async () => Promise.reject(new Error('The hook failed')) }, async () => ({}))
  await app.inject('/after')
  await vi.waitFor(() => expect(lines()).toHaveLength(2))
  expect(lines()).toMatchObject([
    { level: 50, err: { message: 'The hook failed' }, msg: 'The response failed' },
    completed({ route: '/after', statusCode: 200 }),
  ])
})

test('writes nothing below the configured level', async () => {
  const { app, lines } = await start({ ...valid, LOG_LEVEL: 'error' })
  app.get('/throws', async () => {
    throw new Error(MARKER)
  })
  await app.inject('/api/health')
  expect(lines()).toEqual([])
  await app.inject('/throws')
  expect(lines()).toMatchObject([{ level: 50, msg: 'The request failed' }])
})

test('writes nothing at all when the level is silent', async () => {
  const { app, text } = await start({ ...valid, LOG_LEVEL: 'silent' })
  app.get('/throws', async () => {
    throw new Error(MARKER)
  })
  await app.inject('/throws')
  expect(text()).toBe('')
})

test('writes request lines at the default level', async () => {
  const { app, lines } = await start(valid)
  await app.inject('/api/health')
  expect(lines()).toEqual([completed({ route: '/api/health', statusCode: 200 })])
})
