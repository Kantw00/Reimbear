import { Writable } from 'node:stream'
import { can } from '@reimbear/core'
import type { FastifySchema, RouteShorthandOptions } from 'fastify'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type Access, declaredRoutes, routesWithoutAccessRule } from '../src/auth/access.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { ApiError, refusal } from '../src/errors.ts'
import { seedAccess } from './support/access.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { type Call, committedRoutes, snapshotLine, startTestServer } from './support/server.ts'

const NIL_UUID = '00000000-0000-0000-0000-000000000000'

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let people: Awaited<ReturnType<typeof seedAccess>>

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  people = await seedAccess(superDb)
  server = await startTestServer(database)
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

const closed = (properties: object, others: object = {}) => ({
  type: 'object',
  additionalProperties: false,
  properties,
  ...others,
})
const text = { type: 'string' }
const passwordBody = closed({ password: text })
const session = { access: 'session' } as const

test.each<[string, string, RouteShorthandOptions]>([
  ['does not declare its access', '/api/forgotten', {}],
  ...[null, '', 'sesion', 'toString', ['session']].map((access): [string, string, RouteShorthandOptions] => [
    'declares an access that does not exist',
    `/api/access/${JSON.stringify(access)}`,
    { config: { access: access as Access } },
  ]),
  ['is public and has no rate limit', '/api/open', { config: { access: 'public' } }],
  ['takes a password and has no rate limit', '/api/prompt', { config: session, schema: { body: passwordBody } }],
  [
    'takes a password and has no rate limit',
    '/api/nested',
    { config: session, schema: { body: { oneOf: [closed({ code: text }), closed({ currentPassword: text })] } } },
  ],
  ['has an open schema', '/api/loose', { config: session, schema: { body: { type: 'object', properties: {} } } }],
  ['has an open schema', '/api/query', { config: session, schema: { querystring: { type: 'object' } } }],
  ['has an open schema', '/api/short', { config: session, schema: { query: { type: 'object' } } as FastifySchema }],
  [
    'has an open schema',
    '/api/deep',
    { config: session, schema: { body: closed({ lines: { type: 'array', items: { type: 'object' } } }) } },
  ],
  ['has an open schema', '/api/anything', { config: session, schema: { body: closed({ details: {} }) } }],
  [
    'has an open schema',
    '/api/alternatives',
    { config: session, schema: { body: { oneOf: [closed({}), { type: 'object' }] } } },
  ],
  ...[
    ['pattern', { body: closed({}, { patternProperties: { '.*': text } }) }],
    ['names', { body: closed({}, { propertyNames: { maxLength: 5 } }) }],
    ['deep-pattern', { body: closed({ lines: { type: 'array', items: closed({}, { patternProperties: {} }) } }) }],
    ['all-of', { body: { allOf: [closed({}), { type: 'object', patternProperties: { '^a': text } }] } }],
    ['pattern-query', { querystring: closed({}, { patternProperties: { '^filter': text } }) }],
    ['pattern-parameters', { params: { type: 'object', patternProperties: { '.*': text } } }],
    ['names-parameters', { params: closed({}, { propertyNames: { maxLength: 5 } }) }],
  ].map(([name, schema]): [string, string, RouteShorthandOptions] => [
    'has a schema with patternProperties or propertyNames',
    `/api/${name}`,
    { config: session, schema: schema as FastifySchema },
  ]),
  [
    'declares its body per content type',
    '/api/form',
    { config: session, schema: { body: { content: { 'application/json': { schema: closed({}) } } } } },
  ],
])('the server does not start with a route that %s: %s', async (problem, url, options) => {
  const start = startTestServer(database, { beforeReady: (app) => app.post(url, options, async () => ({})) })
  await expect(start).rejects.toThrow(`Route POST ${url} ${problem}`)
})

test('the server starts with schemas that are closed at every depth', async () => {
  const lines = { type: 'array', items: closed({ amount: { type: 'integer' } }) }
  const bodies = [
    closed({ name: text, lines }),
    { oneOf: [closed({ kind: { const: 'saml' } }), closed({ kind: { const: 'oidc' } })] },
    // Fields may have the names of these keywords.
    closed({ patternProperties: text, propertyNames: text }),
    closed({ code: text, recoveryCode: text }, { anyOf: [{ required: ['code'] }, { required: ['recoveryCode'] }] }),
  ]
  const { app, stop } = await startTestServer(database, {
    beforeReady: (app) => {
      bodies.forEach((body, index) => {
        app.post(`/closed/${index}`, { config: session, schema: { body } }, async () => ({}))
      })
    },
  })
  expect(declaredRoutes(app).filter((route) => route.url.startsWith('/closed/'))).toHaveLength(bodies.length)
  await stop()
})

test.each(['closed', 'open'] as const)(
  'the routes are exactly the committed list, with sign-ups %s',
  async (signups) => {
    const { app, stop } = await startTestServer(database, { env: { SIGNUPS: signups } })
    expect(declaredRoutes(app).map(snapshotLine).sort()).toEqual(committedRoutes(signups))
    expect(routesWithoutAccessRule(app)).toEqual([])
    await stop()
  },
)

test('every route refuses whoever its access rule excludes', async () => {
  const { app, call } = server
  const { cookieOf, companies } = people
  const { B, C } = companies
  for (const route of declaredRoutes(app)) {
    const send = (options: Parameters<Call>[2]) =>
      call(route.method, route.url.replaceAll(/:\w+/g, NIL_UUID), { body: {}, ...options })
    const changes = !['GET', 'HEAD', 'OPTIONS'].includes(route.method)
    if (changes && !route.crossSite) {
      expect((await send({ origin: 'https://evil.test' })).statusCode, route.url).toBe(403)
    }
    if (route.access === 'public') continue
    const anonymous = await send({})
    expect([anonymous.statusCode, anonymous.headers['cache-control']], route.url).toEqual([401, 'no-store'])
    if (route.access === 'session:any') continue
    if (route.access === 'session:pending') {
      for (const session of ['full', 'sso']) {
        expect((await send({ cookie: cookieOf(session) })).statusCode, route.url).toBe(403)
      }
      continue
    }
    expect((await send({ cookie: cookieOf('pending') })).statusCode, route.url).toBe(403)
    if (route.access === 'session' || route.access === 'session:password') continue
    expect((await send({ cookie: cookieOf('full'), company: C })).statusCode, route.url).toBe(404)
    // Ada is an employee of B. Every role can create expenses, so no member is refused such a route.
    if (route.access !== 'member' && !can(['employee'], route.access)) {
      expect((await send({ cookie: cookieOf('full'), company: B })).statusCode, route.url).toBe(403)
    }
  }
})

test('a limited route answers RATE_LIMITED with the delay, and gives a success back', async () => {
  const { call, stop } = await startTestServer(database, {
    beforeReady: (app) =>
      app.post(
        '/probe/limited',
        {
          config: { access: 'public', rateLimit: { max: 2, windowSeconds: 60, counts: 'failures' } },
          schema: { body: closed({ ok: { type: 'boolean' } }), response: { 429: refusal('RATE_LIMITED') } },
        },
        async (request) => {
          if (!(request.body as { ok?: boolean }).ok) throw new ApiError(401, 'WRONG')
          return {}
        },
      ),
  })
  let query = 0 // a new query string at each attempt changes nothing: the count belongs to the route
  const attempt = (body: object, ip = '203.0.113.50') => call('POST', `/probe/limited?x=${++query}`, { body, ip })
  expect((await attempt({ ok: true })).statusCode).toBe(200)
  expect([(await attempt({})).statusCode, (await attempt({})).statusCode]).toEqual([401, 401])
  const third = await attempt({})
  expect([third.statusCode, third.json().code, Number(third.headers['retry-after']) > 0]).toEqual([
    429,
    'RATE_LIMITED',
    true,
  ])
  // The schema that the route declares for this answer does not take the delay out of it.
  expect(third.json().retryAfter).toBe(Number(third.headers['retry-after']))
  expect((await attempt({}, '203.0.113.51')).statusCode).toBe(401)
  expect((await attempt({ ok: true, admin: true }, '203.0.113.52')).json()).toEqual({ code: 'INVALID_REQUEST' })
  await stop()
})

test('a body is checked against the schema of the route whatever type it claims', async () => {
  const { call, stop } = await startTestServer(database, {
    beforeReady: (app) => {
      app.addContentTypeParser(
        'application/x-www-form-urlencoded',
        { parseAs: 'string' },
        async (_: unknown, body: string) => Object.fromEntries(new URLSearchParams(body)),
      )
      app.post(
        '/probe/form',
        {
          config: { access: 'public', rateLimit: { max: 100, windowSeconds: 60, counts: 'all' } },
          schema: { body: closed({ name: text }) },
        },
        async (request) => request.body,
      )
    },
  })
  const send = async (body: string) => {
    const headers = { 'content-type': 'application/x-www-form-urlencoded' }
    const answer = await call('POST', '/probe/form', { body, headers })
    return [answer.statusCode, answer.json()]
  }
  expect(await send('name=Ada')).toEqual([200, { name: 'Ada' }])
  expect(await send('name=Ada&admin=true')).toEqual([400, { code: 'INVALID_REQUEST' }])
  await stop()
})

test('a body that is too large or of an unknown type is refused with a code', async () => {
  const { call, stop } = await startTestServer(database, {
    beforeReady: (app) =>
      app.post(
        '/probe/body',
        { config: { access: 'public', rateLimit: { max: 100, windowSeconds: 60, counts: 'all' } } },
        async () => ({}),
      ),
  })
  const send = async (body: string, type: string) => {
    const answer = await call('POST', '/probe/body', { body, headers: { 'content-type': type } })
    return [answer.statusCode, answer.json()]
  }
  expect(await send(JSON.stringify('x'.repeat(1_048_576)), 'application/json')).toEqual([
    413,
    { code: 'BODY_TOO_LARGE' },
  ])
  for (const type of ['application/xml', 'text/plain', 'application/x-www-form-urlencoded']) {
    expect(await send('admin=true', type), type).toEqual([415, { code: 'UNSUPPORTED_MEDIA_TYPE' }])
  }
  expect(await send('{', 'application/json')).toEqual([400, { code: 'INVALID_REQUEST' }])
  await stop()
})

test('the OpenAPI document names every refusal of the guard and of a sign-in with a provider', async () => {
  const { schemas } = (await server.call('GET', '/api/openapi.json')).json().components
  expect(schemas.GuardRefusal.properties.code.enum).toEqual(
    expect.arrayContaining(['UNAUTHENTICATED', 'RATE_LIMITED', 'FORBIDDEN', 'INVALID_REQUEST', 'SERVER_ERROR']),
  )
  expect(schemas.SsoRefusal.properties.code.enum).toContain('SAML_REFUSED')
})

test.each([
  ['http://localhost:3000', 1],
  ['https://reimbear.example', 0],
])('a server at %s warns %i times that its sessions travel in clear', async (PUBLIC_URL, warnings) => {
  const lines: string[] = []
  const logStream = new Writable({
    write(chunk, _encoding, done) {
      lines.push(String(chunk))
      done()
    },
  })
  const { stop } = await startTestServer(database, { env: { PUBLIC_URL, LOG_LEVEL: 'warn' }, build: { logStream } })
  expect(lines.filter((line) => line.includes('PUBLIC_URL'))).toHaveLength(warnings)
  await stop()
})
