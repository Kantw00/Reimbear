import { Writable } from 'node:stream'
import { todayIn } from '@reimbear/core'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { membership } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { mapsSettings, mapsUse, mileageWay, notice, settingChange } from '../src/db/expense-schema.ts'
import { forgetUnusedWays } from '../src/maps/ways.ts'
import { queuedEmails } from './support/identity.ts'
import {
  type FakeMaps,
  fails,
  finds,
  HOST_KEY,
  MAPS_KEY,
  measures,
  PLACES,
  startFakeMaps,
  useMaps,
} from './support/maps-provider.ts'
import { companyIn, type Person } from './support/mileage.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { actionsOf } from './support/rows.ts'
import { startTestServer } from './support/server.ts'

type Server = Awaited<ReturnType<typeof startTestServer>>

let database: TestDatabase
let superDb: Db
let server: Server
/** A server whose operator gave a key for every company. */
let hosted: Server
let maps: FakeMaps
const lines: string[] = []

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  maps = await startFakeMaps()
  const logStream = new Writable({
    write: (chunk, _encoding, done) => {
      lines.push(String(chunk))
      done()
    },
  })
  const build = { logStream }
  server = await startTestServer(database, { env: { LOG_LEVEL: 'trace' }, build })
  const env = { LOG_LEVEL: 'trace', MAPS_API_KEY: HOST_KEY, MAPS_REQUESTS_PER_COMPANY: '3' }
  hosted = await startTestServer(database, { env, build })
  for (const { deps } of [server, hosted]) useMaps(deps, maps)
})

afterAll(async () => {
  await maps?.close()
  await hosted?.stop()
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

beforeEach(() => {
  maps.reply = finds
  maps.asked.length = 0
})

/** Each request comes from another address, so that the limits of the routes stay out of the way. */
let clients = 0
async function send(person: Person, method: string, path: string, body?: object, on = server) {
  clients++
  const ip = `10.4.${clients >> 8}.${clients & 255}`
  const answer = await on.call(method, `/api${path}`, { ...person, body, ip })
  return { status: answer.statusCode, body: answer.body === '' ? null : answer.json() }
}
const refused = (status: number, code: string) => ({ status, body: { code } })

/** A Swiss company with an administrator and an employee, which measures its trips unless `key` says otherwise. */
async function newCompany({ key = true } = {}) {
  const company = await companyIn(superDb, 'CH')
  const [admin, ada] = [await company.person('Zoé', ['admin']), await company.person('Ada')]
  if (key) expect(await send(admin, 'PUT', '/maps/key', { key: MAPS_KEY })).toEqual(working)
  maps.asked.length = 0
  return { ...company, admin, ada }
}
const working = { status: 200, body: { state: 'working' } }

const search = (person: Person, text: string, on = server, language = 'en') =>
  send(person, 'POST', '/mileage/places', { text, language }, on)
const placeOf = async (person: Person, text: keyof typeof PLACES, on = server): Promise<string> =>
  (await search(person, text, on)).body.places[0].place
const measure = (person: Person, from: string, to: string, vehicleKind = 'car', on = server) =>
  send(person, 'POST', '/mileage/ways', { from, to, vehicleKind }, on)
/** Measures from the parliament to the station. */
const toStation = async (person: Person, vehicleKind = 'car') =>
  measure(person, await placeOf(person, 'parliament'), await placeOf(person, 'station'), vehicleKind)
const settingsOf = async (company: string) =>
  (await superDb.select().from(mapsSettings).where(eq(mapsSettings.companyId, company)))[0]
const waysOf = (company: string) => superDb.select().from(mileageWay).where(eq(mileageWay.companyId, company))
const noticesOf = (company: string) =>
  superDb.select({ userId: notice.userId, kind: notice.kind }).from(notice).where(eq(notice.companyId, company))

describe('the key', () => {
  test('is tested and kept encrypted, and only its end is shown again', async () => {
    const { id, admin, ada, person } = await newCompany({ key: false })
    const off = { on: false, provider: 'Geoapify' }
    const mine = { keyOf: 'company', keyEnd: null, requestsToday: 0, dailyRequests: null }
    expect(await send(admin, 'GET', '/maps')).toEqual({ status: 200, body: { ...off, state: 'off', ...mine } })

    expect(await send(admin, 'PUT', '/maps/key', { key: MAPS_KEY })).toEqual(working)
    expect(maps.asked.map(({ headers }) => headers['x-api-key'])).toEqual([MAPS_KEY])
    const now = { ...off, ...mine, on: true, state: 'working', keyEnd: '1234', requestsToday: 1 }
    expect(await send(admin, 'GET', '/maps')).toEqual({ status: 200, body: now })
    expect((await send(await person('Alan', ['accountant']), 'GET', '/maps')).body).toEqual(now)
    expect((await send(ada, 'GET', '/maps')).body).toEqual({ on: true, provider: 'Geoapify' })
    const stored = await settingsOf(id)
    expect(stored).toMatchObject({ setBy: admin.id, testedAt: expect.any(Date), keyEnd: '1234' })
    expect(stored?.keyEncrypted).toMatch(/^v1\./)
  })

  test('is not kept when the provider refuses it, and waits for a test when the provider is away', async () => {
    const { id, admin } = await newCompany({ key: false })
    const put = () => send(admin, 'PUT', '/maps/key', { key: MAPS_KEY })
    maps.reply = fails(401)
    expect(await put()).toEqual(refused(422, 'MAPS_KEY_REFUSED'))
    maps.reply = fails(429)
    expect(await put()).toEqual(refused(422, 'MAPS_LIMIT'))
    expect((await settingsOf(id))?.keyEncrypted ?? null).toBeNull()
    expect(await send(admin, 'POST', '/maps/test')).toEqual(refused(409, 'MAPS_KEY_MISSING'))

    maps.reply = fails(500)
    expect(await put()).toEqual(refused(422, 'MAPS_DOWN'))
    expect(await settingsOf(id)).toMatchObject({ state: 'untested', keyEnd: '1234', testedAt: null })
    expect(await search(admin, 'parliament')).toEqual(refused(409, 'MAPS_OFF'))
    maps.reply = finds
    expect(await send(admin, 'POST', '/maps/test')).toEqual(working)
    // Neither says anything of a key that worked.
    for (const [status, code] of [
      [500, 'MAPS_DOWN'],
      [429, 'MAPS_LIMIT'],
    ] as const) {
      maps.reply = fails(status)
      expect(await send(admin, 'POST', '/maps/test')).toEqual(refused(422, code))
      expect(await settingsOf(id)).toMatchObject({ state: 'working' })
    }
    maps.reply = fails(403)
    expect(await send(admin, 'POST', '/maps/test')).toEqual(refused(422, 'MAPS_KEY_REFUSED'))
    expect(await settingsOf(id)).toMatchObject({ state: 'refused' })
    expect((await actionsOf(superDb, id)).at(-1)).toBe('maps.refused')
  })

  test('is replaced and removed by administrators alone, and the history says so without it', async () => {
    const { id, admin, ada } = await newCompany()
    await send(admin, 'PUT', '/maps/key', { key: 'another-key-of-the-company-5678' })
    for (const [method, path] of [
      ['PUT', '/maps/key'],
      ['POST', '/maps/test'],
      ['DELETE', '/maps/key'],
    ] as const) {
      const body = method === 'PUT' ? { key: MAPS_KEY } : undefined
      expect(await send(ada, method, path, body)).toEqual(refused(403, 'FORBIDDEN'))
    }
    const off = { status: 200, body: { state: 'off' } }
    expect(await send(admin, 'DELETE', '/maps/key')).toEqual(off)
    expect(await send(admin, 'DELETE', '/maps/key')).toEqual(off)
    expect(await settingsOf(id)).toMatchObject({ keyEncrypted: null, keyEnd: null, state: 'off' })
    expect(await search(ada, 'parliament')).toEqual(refused(409, 'MAPS_OFF'))
    const { area, before, after } = settingChange
    const changes = await superDb
      .select({ area, before, after })
      .from(settingChange)
      .where(eq(settingChange.companyId, id))
      .orderBy(settingChange.at)
    expect(changes).toEqual([
      { area: 'maps', before: null, after: { keyEnd: '1234' } },
      { area: 'maps', before: { keyEnd: '1234' }, after: { keyEnd: '5678' } },
      { area: 'maps', before: { keyEnd: '5678' }, after: null },
    ])
  })

  test('is told to every administrator when it is set or replaced, whoever did it included', async () => {
    const { id, admin, person } = await newCompany({ key: false })
    const other = await person('Yan', ['admin'])
    maps.reply = finds
    await send(admin, 'PUT', '/maps/key', { key: MAPS_KEY })
    const told = async () => (await noticesOf(id)).filter(({ kind }) => kind === 'maps-key-changed')
    const both = [admin.id, other.id].sort()
    expect((await told()).map(({ userId }) => userId).sort()).toEqual(both)
    const emails = (await queuedEmails(superDb, 'maps-key-changed')).filter(({ companyId }) => companyId === id)
    expect(emails).toHaveLength(2)
    // One that the provider refuses changes nothing, and one that could not be tested is kept.
    maps.reply = fails(401)
    await send(admin, 'PUT', '/maps/key', { key: 'another-key-of-the-company-5678' })
    expect(await told()).toHaveLength(2)
    maps.reply = fails(500)
    await send(admin, 'PUT', '/maps/key', { key: 'another-key-of-the-company-5678' })
    expect(await told()).toHaveLength(4)
  })

  test('is not kept for someone who lost the right during its test', async () => {
    const { id, person } = await newCompany({ key: false })
    // Not the only one, whom a company cannot lose.
    const admin = await person('Yan', ['admin'])
    maps.reply = (response, asked) => {
      superDb
        .update(membership)
        .set({ roles: ['employee'] })
        .where(and(eq(membership.companyId, id), eq(membership.userId, admin.id)))
        .then(() => finds(response, asked))
    }
    expect(await send(admin, 'PUT', '/maps/key', { key: MAPS_KEY })).toEqual(refused(403, 'FORBIDDEN'))
    expect((await settingsOf(id))?.keyEncrypted ?? null).toBeNull()
  })

  test('that stops working is told once to the administrators, and measures nothing more', async () => {
    const { id, admin, ada } = await newCompany()
    maps.reply = fails(401)
    const answers = await Promise.all([search(ada, 'parliament'), search(ada, 'station')])
    expect(answers).toEqual(Array(2).fill(refused(409, 'MAPS_OFF')))
    maps.asked.length = 0
    expect(await search(ada, 'parliament')).toEqual(refused(409, 'MAPS_OFF'))
    expect(maps.asked).toEqual([])
    expect((await send(admin, 'GET', '/maps')).body).toMatchObject({ on: false, state: 'refused' })
    expect((await noticesOf(id)).filter(({ kind }) => kind === 'maps-stopped')).toEqual([
      { userId: admin.id, kind: 'maps-stopped' },
    ])
    expect(await queuedEmails(superDb, 'maps-stopped')).toHaveLength(1)
  })
})

describe('the key of the installation', () => {
  test('serves every company, which neither sees nor changes it, so many times a day', async () => {
    const { id, admin, ada } = await newCompany({ key: false })
    const seen = { on: true, provider: 'Geoapify', state: 'working', keyOf: 'installation', keyEnd: null }
    expect((await send(admin, 'GET', '/maps', undefined, hosted)).body).toEqual({
      ...{ ...seen, requestsToday: 0, dailyRequests: 3 },
    })
    for (const [method, path] of [
      ['PUT', '/maps/key'],
      ['POST', '/maps/test'],
      ['DELETE', '/maps/key'],
    ] as const) {
      const body = method === 'PUT' ? { key: MAPS_KEY } : undefined
      expect(await send(admin, method, path, body, hosted)).toEqual(refused(409, 'MAPS_KEY_OF_INSTALLATION'))
    }
    for (let n = 0; n < 3; n++) expect((await search(ada, 'parliament', hosted)).status).toBe(200)
    expect(maps.asked.map(({ headers }) => headers['x-api-key'])).toEqual(Array(3).fill(HOST_KEY))
    expect(await search(ada, 'parliament', hosted)).toEqual(refused(422, 'MAPS_LIMIT'))
    expect(maps.asked).toHaveLength(3)
    // Another company has its own day, and this one has the next.
    const other = await newCompany({ key: false })
    expect((await search(other.ada, 'parliament', hosted)).status).toBe(200)
    const day = todayIn('Europe/Zurich', new Date())
    expect(await superDb.select().from(mapsUse).where(eq(mapsUse.companyId, id))).toEqual([
      { companyId: id, day, requests: 3 },
    ])
    await superDb.update(mapsUse).set({ day: '2026-01-01' }).where(eq(mapsUse.companyId, id))
    expect((await search(ada, 'parliament', hosted)).status).toBe(200)
  })

  test('that is refused is for whoever runs the server to change', async () => {
    const { id, ada } = await newCompany({ key: false })
    lines.length = 0
    maps.reply = fails(401)
    expect(await search(ada, 'parliament', hosted)).toEqual(refused(503, 'MAPS_DOWN'))
    expect(lines.join('')).toContain('The provider refuses the key of the installation')
    expect(await noticesOf(id)).toEqual([])
  })
})

describe('places', () => {
  test('are proposed from what is typed, in the language of the person and near the company', async () => {
    const { ada } = await newCompany()
    const { status, body } = await search(ada, ' parliament ', server, 'de')
    expect(status).toBe(200)
    expect(body.places).toEqual([
      {
        place: expect.stringMatching(/^v1\.[\w-]+$/),
        ...{ text: 'Bundesplatz 3, 3003 Bern', name: 'Bundesplatz 3', detail: '3003 Bern, Switzerland' },
      },
    ])
    expect(maps.asked.map(({ query }) => query)).toEqual([
      { text: 'parliament', lang: 'de', limit: '5', format: 'json', bias: 'countrycode:ch' },
    ])
  })

  test('leave out what no trip could keep', async () => {
    const { ada } = await newCompany()
    maps.reply = (response) => {
      const named = (formatted: string) => ({ ...PLACES.station, formatted })
      const results = [named('x'.repeat(201)), named('Bern\u202E'), named('https://evil.test'), PLACES.station]
      response.writeHead(200).end(JSON.stringify({ results }))
    }
    const { body } = await search(ada, 'station')
    expect(body.places.map(({ text }: { text: string }) => text)).toEqual(['Place de la Gare 9, 1003 Lausanne'])
  })

  test('are refused as the provider refuses, and the key stays', async () => {
    const { id, ada } = await newCompany()
    maps.reply = fails(429)
    expect(await search(ada, 'parliament')).toEqual(refused(422, 'MAPS_LIMIT'))
    maps.reply = fails(500)
    expect(await search(ada, 'parliament')).toEqual(refused(503, 'MAPS_DOWN'))
    expect(await settingsOf(id)).toMatchObject({ state: 'working' })
  })

  test('are asked for sixty times a minute by one person', async () => {
    const { ada, person } = await newCompany()
    for (let n = 0; n < 60; n++) expect((await search(ada, 'parliament')).status).toBe(200)
    expect(await search(ada, 'parliament')).toMatchObject({
      status: 429,
      body: { code: 'RATE_LIMITED', retryAfter: expect.any(Number) },
    })
    expect(maps.asked).toHaveLength(60)
    expect((await search(await person('Ben'), 'parliament')).status).toBe(200)
  })
})

describe('a way', () => {
  test('is measured in whole hundreds of metres, and is the same for ninety days', async () => {
    const { id, ada } = await newCompany()
    const first = await toStation(ada)
    expect(first).toEqual({
      status: 200,
      body: {
        ...{ id: expect.any(String), metres: 101_300, minutes: 68, hasFerry: false, hasToll: true },
        ...{ from: 'Bundesplatz 3, 3003 Bern', to: 'Place de la Gare 9, 1003 Lausanne' },
      },
    })
    const routes = () => maps.asked.filter(({ path }) => path === '/v1/routing').map(({ query }) => query)
    expect(routes()).toEqual([
      { waypoints: '46.94657,7.44414|46.51672,6.62911', mode: 'drive', units: 'metric', format: 'json' },
    ])
    expect(await toStation(ada)).toEqual(first)
    expect(routes()).toHaveLength(1)

    expect((await toStation(ada, 'bicycle')).body.id).not.toBe(first.body.id)
    expect(routes()).toHaveLength(2)
    expect(await waysOf(id)).toHaveLength(2)
  })

  test('is that of one person', async () => {
    const { ada, person } = await newCompany()
    const ben = await person('Ben')
    const mine = await toStation(ada)
    expect((await toStation(ben)).body.id).not.toBe(mine.body.id)
  })

  test('is measured from places that this server gave to this person here, less than a day ago', async () => {
    const { ada, person } = await newCompany()
    const [from, to] = [await placeOf(ada, 'parliament'), await placeOf(ada, 'station')]
    const ben = await person('Ben')
    const theirs = await placeOf(ben, 'parliament')
    const elsewhere = await newCompany()
    const foreign = await placeOf(elsewhere.ada, 'parliament')
    maps.asked.length = 0
    const typed = 'Bundesplatz 3, 3003 Bern'
    const altered = `${from.slice(0, 30)}${from[30] === 'A' ? 'B' : 'A'}${from.slice(31)}`
    for (const wrong of [typed, altered, theirs, foreign, 'v1.', JSON.stringify({ text: typed, lat: 46, lon: 7 })]) {
      expect(await measure(ada, wrong, to), wrong).toEqual(refused(422, 'UNKNOWN_PLACE'))
      expect(await measure(ada, to, wrong), wrong).toEqual(refused(422, 'UNKNOWN_PLACE'))
    }
    const now = Date.now
    try {
      Date.now = () => now() + 86_400_000 + 60_000
      expect(await measure(ada, from, to)).toEqual(refused(422, 'UNKNOWN_PLACE'))
    } finally {
      Date.now = now
    }
    expect(maps.asked).toEqual([])
    expect((await measure(ada, from, to)).status).toBe(200)
  })

  test('is not there where no road is, or where nobody has to go', async () => {
    const { id, ada } = await newCompany()
    maps.reply = measures(null)
    expect(await toStation(ada)).toEqual(refused(422, 'NO_WAY'))
    maps.reply = measures({ distance: 99, time: 5 })
    expect(await toStation(ada)).toEqual(refused(422, 'NO_WAY'))
    maps.reply = (response, asked) => (asked.path === '/v1/routing' ? fails(400) : finds)(response, asked)
    expect(await toStation(ada)).toEqual(refused(422, 'NO_WAY'))
    maps.reply = (response, asked) => (asked.path === '/v1/routing' ? fails(500) : finds)(response, asked)
    expect(await toStation(ada)).toEqual(refused(503, 'MAPS_DOWN'))
    expect(await waysOf(id)).toEqual([])
  })

  test('is measured twenty times a minute by one person', async () => {
    const { ada } = await newCompany()
    const [from, to] = [await placeOf(ada, 'parliament'), await placeOf(ada, 'station')]
    for (let n = 0; n < 20; n++) expect((await measure(ada, from, to)).status).toBe(200)
    expect(await measure(ada, from, to)).toMatchObject({ status: 429, body: { code: 'RATE_LIMITED' } })
  })

  test('that no trip uses is not given again when it is about to go, and goes after thirty days', async () => {
    const { id, ada } = await newCompany()
    const age = (days: number) =>
      superDb
        .update(mileageWay)
        .set({ measuredAt: sql`now() - make_interval(days => ${days})` })
        .where(eq(mileageWay.companyId, id))
    const { body } = await toStation(ada)
    await age(28)
    expect((await toStation(ada)).body.id).toBe(body.id)
    await age(29)
    await forgetUnusedWays(server.deps)
    expect(await waysOf(id)).toHaveLength(1)
    const next = (await toStation(ada)).body.id
    expect(next).not.toBe(body.id)
    await superDb
      .update(mileageWay)
      .set({ measuredAt: sql`now() - interval '30 days 1 minute'` })
      .where(eq(mileageWay.id, body.id))
    await forgetUnusedWays(server.deps)
    expect((await waysOf(id)).map((way) => way.id)).toEqual([next])
  })
})

test('nothing that was typed, found or used as a key is in a log, whatever the provider answers', async () => {
  const { id, admin, ada } = await newCompany()
  lines.length = 0
  await toStation(ada)
  const [from, to] = [await placeOf(ada, 'parliament'), await placeOf(ada, 'station')]
  for (const status of [400, 429, 500]) {
    maps.reply = fails(status)
    await search(ada, 'Bundesplatz')
    await measure(ada, from, to, 'moped')
  }
  // Nobody listens: the error of `fetch` names the address that was asked.
  server.deps.mapsFor = hosted.deps.mapsFor
  const url = maps.url
  maps.url = 'http://127.0.0.1:9'
  try {
    expect(await search(ada, 'Bundesplatz')).toEqual(refused(503, 'MAPS_DOWN'))
    expect(await send(admin, 'PUT', '/maps/key', { key: `${MAPS_KEY}5` })).toEqual(refused(422, 'MAPS_DOWN'))
  } finally {
    maps.url = url
  }
  // What the database refuses holds the values of the query.
  await superDb.execute(sql`alter table app.mileage_way add constraint refused check (metres = 100) not valid`)
  try {
    maps.reply = finds
    await send(admin, 'POST', '/maps/test')
    expect(await measure(ada, from, to, 'moped')).toMatchObject({ status: 500 })
  } finally {
    await superDb.execute(sql`alter table app.mileage_way drop constraint refused`)
  }
  const log = lines.join('')
  expect(log).toContain('Request completed')
  expect(log).toContain('The request failed')
  for (const word of [MAPS_KEY, HOST_KEY, 'Bundesplatz', 'Lausanne', 'parliament', '46.94657', from, to]) {
    expect(log, word).not.toContain(word)
  }
  expect(
    JSON.stringify(await superDb.select().from(settingChange).where(eq(settingChange.companyId, id))),
  ).not.toContain(MAPS_KEY)
})

test('a request without the fields of its route is refused before anything is asked', async () => {
  const { ada } = await newCompany()
  for (const body of [{}, { from: 'a', to: 'b', vehicleKind: 'boat' }, { from: '', to: 'b', vehicleKind: 'car' }]) {
    expect(await send(ada, 'POST', '/mileage/ways', body)).toEqual(refused(400, 'INVALID_REQUEST'))
  }
  expect(await search(ada, 'x'.repeat(201))).toEqual(refused(400, 'INVALID_REQUEST'))
  expect(await search(ada, 'Bern', server, 'es')).toEqual(refused(400, 'INVALID_REQUEST'))
  expect(maps.asked).toEqual([])
})
