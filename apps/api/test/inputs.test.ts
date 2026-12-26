import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type Access, declaredRoutes } from '../src/auth/access.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { seedCompany, seedMember, seedPerson, seedSession } from './support/identity.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { startTestServer } from './support/server.ts'

type Schema = {
  type?: string | string[]
  format?: string
  nullable?: boolean
  enum?: unknown[]
  properties?: Record<string, Schema>
  items?: Schema
  oneOf?: Schema[]
  anyOf?: Schema[]
}
/** A place in a body: the names and positions that lead to it. */
type Path = readonly (string | number)[]
type Operation = {
  parameters?: { in: string; name: string; schema: Schema }[]
  requestBody?: { content: Record<string, { schema: Schema }> }
}
type Route = { method: string; url: string; access: Access; operation: Operation; bodies: Schema[] }

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let company: string
let cookies: { full: string; pending: string }
let routes: Route[]

// Someone whom no route refuses, so that every request reaches the check of what it holds.
beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database, { env: { SIGNUPS: 'open' } })
  company = (await seedCompany(superDb)).id
  const { id } = await seedPerson(superDb, { email: 'ada@inputs.test', secondFactor: true })
  await seedMember(superDb, company, id, ['employee', 'manager', 'accountant', 'admin'])
  cookies = {
    full: (await seedSession(superDb, id, 'password+totp')).cookie,
    pending: (await seedSession(superDb, id, 'password')).cookie,
  }

  const { paths } = (await server.call('GET', '/api/openapi.json')).json()
  routes = declaredRoutes(server.app).flatMap(({ method, url, access, crossSite }) => {
    const operation: Operation | undefined = paths[url.replaceAll(/:(\w+)/g, '{$1}')]?.[method.toLowerCase()]
    if (!operation) return []
    // The fields of a form, which only a provider sends from another site, are always texts.
    const body = crossSite ? undefined : operation.requestBody?.content['application/json']?.schema
    return [{ method, url, access, operation, bodies: body ? alternatives(body) : [] }]
  })
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

/** The schemas of which a value matches one, without that of null alone. */
function alternatives(schema: Schema): Schema[] {
  const others = schema.oneOf ?? schema.anyOf
  return others ? others.filter(({ type }) => type !== 'null').flatMap(alternatives) : [schema]
}

const typeOf = (value: unknown) => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value)

function typesOf(schema: Schema): Set<string> {
  const named = [schema.type ?? []].flat().map((type) => (type === 'integer' ? 'number' : type))
  const types = new Set(named.length > 0 ? named : (schema.enum ?? []).map(typeOf))
  if (schema.nullable) types.add('null')
  for (const other of schema.oneOf ?? schema.anyOf ?? []) for (const type of typesOf(other)) types.add(type)
  return types
}

const matches = (schema: Schema, value: unknown): boolean => {
  const validate = server.app.validatorCompiler?.({ schema, method: 'POST', url: '/', httpPart: 'body' })
  return validate?.(structuredClone(value)) === true
}

const TEXTS = ['text', '2026-01-01', '#102030', '123456789', '0.5', 'CH', 'a-key-of-more-than-twenty-characters']

/** A value that a schema accepts, with every property that it names. */
function sampleOf(schema: Schema): unknown {
  const [first = schema] = alternatives(schema)
  if (first !== schema) return sampleOf(first)
  if (schema.enum) return schema.enum[0]
  if (schema.format === 'uuid') return randomUUID()
  if (schema.properties) {
    return Object.fromEntries(Object.entries(schema.properties).map(([name, field]) => [name, sampleOf(field)]))
  }
  if (schema.items) return [sampleOf(schema.items)]
  return [...TEXTS, 1, 1000, true].find((value) => matches(schema, value))
}

/** Every field of a body, at any depth, with where it is. */
function fieldsOf(schema: Schema, path: Path = []): { path: Path; field: Schema }[] {
  const [first = schema] = alternatives(schema)
  const inside = first.items ? [[0, first.items] as const] : Object.entries(first.properties ?? {})
  return inside.flatMap(([name, field]) => [{ path: [...path, name], field }, ...fieldsOf(field, [...path, name])])
}

/** The body with another value in one place. */
function withValue(body: unknown, [name, ...rest]: Path, value: unknown): unknown {
  if (name === undefined) return value
  const copy = structuredClone(body) as Record<string | number, unknown>
  copy[name] = withValue(copy[name], rest, value)
  return copy
}

let requests = 0

/** Sends a request from a client of its own, because a limit counts the attempts of each. Those of a person start again. */
async function send({ method, url, access }: Route, options: { url?: string; body?: unknown }) {
  requests += 1
  if (requests % 20 === 0) await superDb.execute('delete from auth.rate_limit')
  const ip = `10.0.${requests >> 8}.${requests & 255}`
  const cookie = access === 'session:pending' ? cookies.pending : cookies.full
  const target = options.url ?? url.replaceAll(/:\w+/g, () => randomUUID())
  return server.call(method, target, { cookie, company, ip, ...('body' in options ? { body: options.body } : {}) })
}

test('a body is taken as it was sent: a field of another type is refused by every route', async () => {
  const values = ['', '1', 'true', 0, 1, true, false, null, {}]
  const accepted: string[] = []
  for (const route of routes) {
    for (const schema of route.bodies) {
      const body = sampleOf(schema)
      expect(matches(schema, body), `${route.method} ${route.url} ${JSON.stringify(body)}`).toBe(true)
      for (const { path, field } of fieldsOf(schema)) {
        const types = typesOf(field)
        for (const value of [...values, [sampleOf(field)]].filter((value) => !types.has(typeOf(value)))) {
          const answer = await send(route, { body: withValue(body, path, value) })
          const isRefused = answer.statusCode === 400 && answer.json().code === 'INVALID_REQUEST'
          // The schema refuses it, and not something that the route found out later.
          if (isRefused && !matches(schema, withValue(body, path, value))) continue
          accepted.push(`${route.method} ${route.url} ${path.join('.')} = ${JSON.stringify(value)}`)
        }
      }
    }
  }
  expect(accepted).toEqual([])
  expect(requests).toBeGreaterThan(300)
}, 120_000)

test('paths and queries hold texts, which are read as the numbers that they are', async () => {
  const get = async (url: string) => (await server.call('GET', url, { cookie: cookies.full, company })).statusCode
  expect(await get('/api/audit-events?limit=1&before=5')).toBe(200)
  expect(await get('/api/mileage/years/2026')).toBe(200)
  expect(await get('/api/mileage/years/this')).toBe(400)
})

test('an id is a UUID and nothing else, wherever a route takes one', async () => {
  const notIds = [`urn:uuid:${randomUUID()}`, 'a'.repeat(40)]
  const wrong: string[] = []
  const check = async (route: Route, name: string, options: Parameters<typeof send>[1]) => {
    const { statusCode } = await send(route, options)
    if (statusCode !== 400 && statusCode !== 404) wrong.push(`${route.method} ${route.url} ${name}: ${statusCode}`)
  }
  let checked = 0
  for (const route of routes) {
    const { url, operation, bodies } = route
    for (const notId of notIds) {
      for (const [parameter] of url.matchAll(/:\w+/g)) {
        checked += 1
        const others = url.replace(parameter, notId).replaceAll(/\/:\w+/g, () => `/${randomUUID()}`)
        await check(route, parameter, { url: others, ...(bodies[0] ? { body: sampleOf(bodies[0]) } : {}) })
      }
      for (const { name, schema } of operation.parameters?.filter((each) => each.in === 'query') ?? []) {
        if (schema.format !== 'uuid') continue
        checked += 1
        await check(route, name, { url: `${url.replaceAll(/:\w+/g, () => randomUUID())}?${name}=${notId}` })
      }
      for (const schema of bodies) {
        for (const { path } of fieldsOf(schema).filter(({ field }) => field.format === 'uuid')) {
          checked += 1
          await check(route, path.join('.'), { body: withValue(sampleOf(schema), path, notId) })
        }
      }
    }
  }
  expect(wrong).toEqual([])
  expect(checked).toBeGreaterThan(80)
}, 120_000)
