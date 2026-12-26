import { Writable } from 'node:stream'
import type { FastifyBaseLogger, FastifyInstance, FastifyRequest } from 'fastify'
import { expect, onTestFinished, test, vi } from 'vitest'
import { loadConfig } from '../src/config.ts'
import { ApiError } from '../src/errors.ts'
import { RequestLogController, withoutCredentials } from '../src/logging.ts'
import { buildServer } from '../src/server.ts'
import { apart, valid } from './valid-env.ts'

type Line = Record<string, unknown>

type Started = {
  app: FastifyInstance
  /** Everything written to the log so far. */
  text: () => string
  /** The log so far, one parsed object per line. */
  lines: () => Line[]
}

/** The most talkative level, so that a test sees everything the server can write. */
const talkative = { ...valid, ...apart, LOG_LEVEL: 'trace' }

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
const PROXY_AUTHORIZATION = 'Basic SECRET-IN-PROXY-AUTHORIZATION'
const SECRETS = [QUERY_SECRET, COOKIE, AUTHORIZATION, SET_COOKIE, PROXY_AUTHORIZATION]
const MARKER = 'connect failed for postgres://reimbear_app:app-password@db.internal/reimbear'

/**
 * Sends one request, with a cookie and an authorization header, to a route that writes to the log as the given
 * function says. The first line of the log is what the function wrote, unless it wrote several.
 */
async function logged(write: (log: FastifyBaseLogger, request: FastifyRequest) => void): Promise<Started> {
  const started = await start()
  started.app.get('/logs', { config: { access: 'public' } }, async (request) => {
    write(request.log, request)
    return {}
  })
  const response = await started.app.inject({ url: '/logs', headers: { cookie: COOKIE, authorization: AUTHORIZATION } })
  expect(response.statusCode).toBe(200)
  return started
}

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
  app.post('/api/lookups/:reportId/lines', { config: { access: 'session:any' } }, async () => ({}))
  await app.inject({
    method: 'POST',
    url: `/api/lookups/8f14e45f/lines?token=${QUERY_SECRET}`,
    headers: { origin: valid.PUBLIC_URL },
  })
  expect(lines()).toEqual([completed({ method: 'POST', route: '/api/lookups/:reportId/lines', statusCode: 401 })])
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
  expect(response.json()).toEqual({ code: 'INVALID_REQUEST' })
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
  app.get('/throws', { config: { access: 'public' } }, async () => {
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
    code: 'SERVER_ERROR',
    error: 'Internal Server Error',
    message: 'The server could not complete the request',
    requestId: failure?.requestId,
  })
  expect(text()).not.toContain(QUERY_SECRET)
})

test('logs the code and the cause of a server error', async () => {
  const { app, lines } = await start()
  app.get('/throws', { config: { access: 'public' } }, async () => {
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
  app.get('/throws', { config: { access: 'public' } }, async () => {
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
  app.get('/throws/text', { config: { access: 'public' } }, async () => {
    throw 'out of disk space'
  })
  app.get('/throws/object', { config: { access: 'public' } }, async () => {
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
  app.get('/throws', { config: { access: 'public' } }, async () => {
    throw Object.defineProperty(new Error(MARKER), 'code', {
      get() {
        throw new Error('The code cannot be read')
      },
    })
  })
  const response = await app.inject('/throws')
  expect(response.statusCode).toBe(500)
  expect(lines()).toMatchObject([
    { level: 50, err: { message: 'The code cannot be read' }, msg: 'The request failed' },
    completed({ route: '/throws', statusCode: 500 }),
  ])
})

test('keeps what an error carries besides its message, code, stack and cause out of the log', async () => {
  const { app, text, lines } = await start()
  app.get('/throws', { config: { access: 'public' } }, async () => {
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
  app.get('/missing', { config: { access: 'public' } }, async () => {
    throw new ApiError(404, 'NOT_FOUND')
  })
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
  await app.inject('/missing')
  await app.inject('/validated?limit=many')
  expect(lines()).toEqual([
    completed({ route: '/missing', statusCode: 404 }),
    completed({ route: '/validated', statusCode: 400 }),
  ])
})

test('redacts the authorization, cookie and set-cookie headers from anything that is logged', async () => {
  const { app, text, lines } = await start()
  app.get('/logs-headers', { config: { access: 'public' } }, async (request, reply) => {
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

test('redacts these headers however their names are capitalised', async () => {
  const { text, lines } = await logged((log) =>
    log.info({
      headers: {
        Authorization: AUTHORIZATION,
        Cookie: COOKIE,
        'Set-Cookie': SET_COOKIE,
        'PROXY-AUTHORIZATION': PROXY_AUTHORIZATION,
        Accept: 'application/json',
      },
    }),
  )
  expect(lines()[0]?.headers).toEqual({
    Authorization: '[redacted]',
    Cookie: '[redacted]',
    'Set-Cookie': '[redacted]',
    'PROXY-AUTHORIZATION': '[redacted]',
    Accept: 'application/json',
  })
  for (const secret of SECRETS) expect(text()).not.toContain(secret)
})

test('redacts these headers at any depth', async () => {
  const { text, lines } = await logged((log) => {
    log.info({ a: { b: { headers: { authorization: AUTHORIZATION, accept: 'text/html' } } } })
    log.info({ attempts: [{ exchange: { response: { headers: { 'Set-Cookie': [SET_COOKIE, 'theme=dark'] } } } }] })
    log.info({ Cookie: COOKIE, 'proxy-authorization': PROXY_AUTHORIZATION })
  })
  expect(lines().slice(0, 3)).toMatchObject([
    { a: { b: { headers: { authorization: '[redacted]', accept: 'text/html' } } } },
    { attempts: [{ exchange: { response: { headers: { 'Set-Cookie': '[redacted]' } } } }] },
    { Cookie: '[redacted]', 'proxy-authorization': '[redacted]' },
  ])
  for (const secret of SECRETS) expect(text()).not.toContain(secret)
  expect(text()).not.toContain('theme=dark')
})

test('redacts these headers at a depth that few objects reach', async () => {
  let nested: Record<string, unknown> = { Cookie: COOKIE }
  for (let depth = 0; depth < 500; depth++) nested = { next: nested }
  const { text, lines } = await logged((log) => log.info({ nested }))
  expect(lines()).toHaveLength(2)
  expect(text()).toContain('[redacted]')
  expect(text()).not.toContain(COOKIE)
})

test('redacts the headers that an error carries, under whichever key the error is logged', async () => {
  const refusal = Object.assign(new Error('The identity provider refused the request'), {
    config: { headers: { authorization: AUTHORIZATION, Accept: 'application/json' } },
    response: { status: 401, headers: { 'Set-Cookie': [SET_COOKIE] } },
  })
  const { text, lines } = await logged((log) => {
    log.warn({ error: refusal }, 'Signing in failed')
    log.warn({ attempt: { failure: refusal } }, 'Signing in failed')
  })
  const record = {
    config: { headers: { authorization: '[redacted]', Accept: 'application/json' } },
    response: { status: 401, headers: { 'Set-Cookie': '[redacted]' } },
  }
  expect(lines().slice(0, 2)).toMatchObject([{ error: record }, { attempt: { failure: record } }])
  for (const secret of SECRETS) expect(text()).not.toContain(secret)
})

test('redacts these headers in what an object makes of itself for the log', async () => {
  const { text, lines } = await logged((log) =>
    log.info({
      failure: { toJSON: () => ({ name: 'RequestError', config: { headers: { Authorization: AUTHORIZATION } } }) },
    }),
  )
  expect(lines()[0]?.failure).toEqual({ name: 'RequestError', config: { headers: { Authorization: '[redacted]' } } })
  expect(text()).not.toContain(AUTHORIZATION)
})

test('redacts the values of these headers in a list of names and values', async () => {
  const { text, lines } = await logged((log, request) => {
    // What Node keeps of the headers as they arrived: names and values in turn.
    expect(request.raw.rawHeaders).toContain(COOKIE)
    expect(request.raw.rawHeaders).toContain(AUTHORIZATION)
    log.info({ rawHeaders: request.raw.rawHeaders })
    log.info({ received: ['Host', 'expenses.example.com', 'COOKIE', COOKIE, 'Authorization', AUTHORIZATION] })
    log.info({
      sent: [
        ['Accept', 'application/json'],
        ['Proxy-Authorization', PROXY_AUTHORIZATION],
        ['Set-Cookie', [SET_COOKIE]],
      ],
    })
  })
  const [raw, received, sent] = lines()
  expect(raw?.rawHeaders).toEqual(expect.arrayContaining(['cookie', 'authorization', '[redacted]', 'lightMyRequest']))
  expect(received?.received).toEqual([
    'Host',
    'expenses.example.com',
    'COOKIE',
    '[redacted]',
    'Authorization',
    '[redacted]',
  ])
  expect(sent?.sent).toEqual([
    ['Accept', 'application/json'],
    ['Proxy-Authorization', '[redacted]'],
    ['Set-Cookie', '[redacted]'],
  ])
  for (const secret of SECRETS) expect(text()).not.toContain(secret)
})

test('redacts the value of a header whose name follows a value that reads like a header name', async () => {
  // A client chooses the values it sends. One that reads like a name must not shift what is taken for a value.
  const { text, lines } = await logged((log) =>
    log.info({ received: ['X-Note', 'Cookie', 'Cookie', COOKIE, 'Accept', 'text/html'] }),
  )
  expect(lines()[0]?.received).toEqual(['X-Note', 'Cookie', '[redacted]', '[redacted]', 'Accept', 'text/html'])
  expect(text()).not.toContain(COOKIE)
})

test('redacts these headers in what a logger is told to add to each of its lines', async () => {
  const { text, lines } = await logged((log) => {
    const child = log.child({ upstream: { headers: { Authorization: AUTHORIZATION, Accept: 'application/json' } } })
    child.info('Calling the identity provider')
    child.child({ Cookie: COOKIE }).info('Calling it again')
  })
  expect(lines().slice(0, 2)).toMatchObject([
    {
      upstream: { headers: { Authorization: '[redacted]', Accept: 'application/json' } },
      msg: 'Calling the identity provider',
    },
    {
      upstream: { headers: { Authorization: '[redacted]', Accept: 'application/json' } },
      Cookie: '[redacted]',
      msg: 'Calling it again',
    },
  ])
  for (const secret of SECRETS) expect(text()).not.toContain(secret)
})

test('redacts these headers in an object that is written into the message', async () => {
  const headers = { Authorization: AUTHORIZATION, Accept: 'application/json' }
  const { text, lines } = await logged((log) => {
    log.info('Sending %j', headers)
    log.info('Sending %o to %s', { request: { headers } }, 'the identity provider')
    log.info({ attempt: 2 }, 'Sending %O', [['Cookie', COOKIE]])
  })
  expect(lines().slice(0, 3)).toMatchObject([
    { msg: 'Sending {"Authorization":"[redacted]","Accept":"application/json"}' },
    {
      msg: 'Sending {"request":{"headers":{"Authorization":"[redacted]","Accept":"application/json"}}} to the identity provider',
    },
    { attempt: 2, msg: 'Sending [["Cookie","[redacted]"]]' },
  ])
  for (const secret of SECRETS) expect(text()).not.toContain(secret)
  // The caller's own objects are left as they were.
  expect(headers.Authorization).toBe(AUTHORIZATION)
})

test('leaves an object out of the message when it cannot be checked for these headers', async () => {
  const circular: unknown[] = ['Cookie', COOKIE]
  circular.push(circular)
  const { text, lines } = await logged((log) => log.info('Sending %s and %j', circular, circular))
  expect(lines()[0]?.msg).toBe(
    "Sending [left out: it cannot be turned into JSON] and '[left out: it cannot be turned into JSON]'",
  )
  expect(text()).not.toContain(COOKIE)
})

test('writes an object without these headers into the message as it was written before', async () => {
  const failure = new Error('The identity provider did not answer')
  const { lines } = await logged((log) =>
    log.info('Failed with %s at %s after %j', failure, new URL('https://sso.example/token'), { attempts: 3 }),
  )
  expect(lines()[0]?.msg).toBe(
    'Failed with Error: The identity provider did not answer at https://sso.example/token after {"attempts":3}',
  )
})

test('leaves alone a line that names these headers without holding one', async () => {
  const fields = {
    cookiePolicy: 'strict',
    note: 'No cookie and no authorization header came with the request',
    cookies: 0,
    authorizationScheme: ['Bearer'],
    amounts: [1.5, 20, -3],
    nothing: null,
    done: true,
  }
  const { lines } = await logged((log) => log.info(fields, 'Checked the cookie'))
  expect(lines()[0]).toEqual({
    level: 30,
    time: expect.any(Number),
    requestId: expect.any(String),
    ...fields,
    msg: 'Checked the cookie',
  })
})

test('does not change the object that a log call is given', async () => {
  const headers = { Authorization: AUTHORIZATION }
  const pairs = ['Cookie', COOKIE]
  const { text } = await logged((log) => log.info({ headers, pairs }))
  expect(headers).toEqual({ Authorization: AUTHORIZATION })
  expect(pairs).toEqual(['Cookie', COOKIE])
  for (const secret of SECRETS) expect(text()).not.toContain(secret)
})

test('replaces a line that cannot be checked for these headers', () => {
  for (const line of [`{"Cookie":"${COOKIE}"`, `Cookie: ${COOKIE}\n`, `"Authorization ${AUTHORIZATION}`]) {
    const written = withoutCredentials(line)
    expect(written.endsWith('\n')).toBe(true)
    expect(JSON.parse(written)).toEqual({
      level: 50,
      time: expect.any(Number),
      msg: 'A log line could not be checked for credentials and was left out',
    })
  }
})

test('passes on, character for character, a line that names none of these headers', () => {
  const line = '{"level":30,"time":1766620800000,"amount":1.50,"amount":2e3,"msg":"Two fields of one name"}\n'
  expect(withoutCredentials(line)).toBe(line)
})

test('logs a request object as its method and route, without its URL', async () => {
  const { app, text, lines } = await start()
  app.get('/api/lookups/:reportId', { config: { access: 'public' } }, async (request) => {
    request.log.info({ req: request }, 'Looking for the report')
    return {}
  })
  await app.inject(`/api/lookups/8f14e45f?token=${QUERY_SECRET}`)
  expect(lines()[0]).toMatchObject({ req: { method: 'GET', route: '/api/lookups/:reportId' } })
  expect(text()).not.toContain('8f14e45f')
  expect(text()).not.toContain(QUERY_SECRET)
})

test('logs the request that Node made as its method, without its URL', async () => {
  const { app, text, lines } = await start()
  app.get('/api/lookups/:reportId', { config: { access: 'public' } }, async (request) => {
    request.log.info({ req: request.raw }, 'Looking for the report')
    return {}
  })
  await app.inject(`/api/lookups/8f14e45f?token=${QUERY_SECRET}`)
  expect(lines()[0]).toMatchObject({ req: { method: 'GET', route: 'unmatched' } })
  expect(text()).not.toContain('8f14e45f')
  expect(text()).not.toContain(QUERY_SECRET)
})

test('logs a request that is null as null', async () => {
  const { lines } = await logged((log) => log.info({ req: null }, 'No request'))
  expect(lines()[0]).toMatchObject({ req: null, msg: 'No request' })
})

test('keeps the errors of an error that gathers several, and stops at the same depth as for causes', async () => {
  const several = new AggregateError([new Error('No answer from ::1'), 'refused'], 'Every address failed')
  const endless = new AggregateError([], 'A failure that holds itself')
  endless.errors.push(endless)
  const { lines } = await logged((log) => {
    log.error({ err: several }, 'Failed')
    log.error({ err: endless }, 'Failed')
  })
  expect(lines()[0]?.err).toMatchObject({
    type: 'AggregateError',
    message: 'Every address failed',
    errors: [
      { type: 'Error', message: 'No answer from ::1', stack: expect.any(String) },
      { type: 'string', message: 'refused' },
    ],
  })
  expect(JSON.stringify(lines()[1]).split('"message":"A failure that holds itself"')).toHaveLength(7)
})

test('keeps the URL out of the warning about a reply that is sent twice', async () => {
  const { app, text, lines } = await start()
  app.get('/twice', { config: { access: 'public' } }, (_request, reply) => {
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
  app.get('/early', { config: { access: 'public' } }, async (request, reply) => {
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
  app.get(
    '/after',
    { config: { access: 'public' }, onResponse: async () => Promise.reject(new Error('The hook failed')) },
    async () => ({}),
  )
  await app.inject('/after')
  await vi.waitFor(() => expect(lines()).toHaveLength(2))
  expect(lines()).toMatchObject([
    { level: 50, err: { message: 'The hook failed' }, msg: 'The response failed' },
    completed({ route: '/after', statusCode: 200 }),
  ])
})

test('writes nothing below the configured level', async () => {
  const { app, lines } = await start({ ...valid, ...apart, LOG_LEVEL: 'error' })
  app.get('/throws', { config: { access: 'public' } }, async () => {
    throw new Error(MARKER)
  })
  await app.inject('/api/health')
  expect(lines()).toEqual([])
  await app.inject('/throws')
  expect(lines()).toMatchObject([{ level: 50, msg: 'The request failed' }])
})

test('writes nothing at all when the level is silent', async () => {
  const { app, text } = await start({ ...valid, ...apart, LOG_LEVEL: 'silent' })
  app.get('/throws', { config: { access: 'public' } }, async () => {
    throw new Error(MARKER)
  })
  await app.inject('/throws')
  expect(text()).toBe('')
})

test('writes request lines at the default level', async () => {
  const { app, lines } = await start({ ...valid, ...apart })
  await app.inject('/api/health')
  expect(lines()).toEqual([completed({ route: '/api/health', statusCode: 200 })])
})
