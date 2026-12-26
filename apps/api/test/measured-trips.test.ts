import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { rateLimit } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { mapsSettings, mileageRate, mileageTrip, mileageWay, report } from '../src/db/expense-schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import { errorCode } from '../src/error-code.ts'
import { seedCategory } from './support/expenses.ts'
import {
  type FakeMaps,
  finds,
  MAPS_KEY,
  measures,
  type PLACES,
  startFakeMaps,
  useMaps,
} from './support/maps-provider.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { answerOf, type Colleague, type ReportCompany, refused, reportCompany } from './support/report-company.ts'
import { startTestServer } from './support/server.ts'

// The distance of a trip that comes from a measured way, and what whoever approves is told of it.

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let maps: FakeMaps
let acme: ReportCompany
let olga: Colleague
let car: string
let categoryId: string

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  maps = await startFakeMaps()
  server = await startTestServer(database)
  useMaps(server.deps, maps)
})

afterAll(async () => {
  await maps?.close()
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

const ask = (who: Colleague, method: string, url: string, body?: object) => answerOf(who.call(method, url, body))
async function ok(who: Colleague, method: string, url: string, body?: object) {
  const answer = await ask(who, method, url, body)
  expect(answer.status, `${method} ${url} ${JSON.stringify(answer.body)}`).toBeLessThan(300)
  return answer.body
}

const giveKey = (company = acme) => ok(company.adam, 'PUT', '/maps/key', { key: MAPS_KEY })
/** Adds a vehicle that the company has a rate for: Switzerland has one for cars only. */
const addVehicle = async (who: Colleague, kind: 'car' | 'motorcycle' | 'bicycle' = 'car'): Promise<string> => {
  const id = randomUUID()
  if (kind !== 'car') {
    const rate = { companyId: acme.id, vehicleKind: kind, fromDay: '2026-01-01', perKm: '0.40' }
    await superDb.insert(mileageRate).values(rate)
  }
  await ok(who, 'POST', '/vehicles', { id, name: 'Mine', registration: 'BE 1', kind })
  return id
}

beforeEach(async () => {
  maps.reply = finds
  // Every request comes from one address here, and the key is given in each test.
  await superDb.delete(rateLimit)
  acme = await reportCompany(superDb, server.call)
  olga = acme.olga
  await giveKey()
  car = await addVehicle(olga)
  categoryId = await seedCategory(superDb, acme.id)
})

const BERN = 'Bundesplatz 3, 3003 Bern'
const LAUSANNE = 'Place de la Gare 9, 1003 Lausanne'
const GENEVA = 'Route de l’Aéroport 21, 1215 Genève'
/** What the provider of the tests measures between any two places. */
const METRES = 101_300

async function wayOf(
  who: Colleague,
  {
    from = 'parliament',
    to = 'station',
    vehicleKind = 'car',
  }: { [K in 'from' | 'to']?: keyof typeof PLACES } & {
    vehicleKind?: string
  } = {},
): Promise<string> {
  const place = async (text: string) =>
    (await ok(who, 'POST', '/mileage/places', { text, language: 'en' })).places[0].place
  const way = await ok(who, 'POST', '/mileage/ways', { from: await place(from), to: await place(to), vehicleKind })
  return way.id
}

const tripWith = (input: object = {}) => ({
  ...{ id: randomUUID(), spentOn: '2026-12-01', vehicleId: car, from: BERN, to: LAUSANNE, metres: METRES },
  categoryId,
  ...input,
})
/** Makes a trip of Olga, on the way from Bern to Lausanne unless `input` says otherwise. */
const newTrip = async (input: object = {}) => {
  const measured = 'measured' in input ? {} : { measured: { wayId: await wayOf(olga), bothWays: false } }
  return ok(olga, 'POST', '/mileage', tripWith({ ...measured, ...input }))
}
const change = async (id: string, changes: object) => {
  const { version } = await ok(olga, 'GET', `/expenses/${id}`)
  return ask(olga, 'PATCH', `/mileage/${id}`, { version, ...changes })
}
const shown = (id: string, who = olga) => ok(who, 'GET', `/expenses/${id}`)
const marksOf = ({ findings }: { findings: { kind: string; detail?: object }[] }) =>
  findings.filter(({ kind }) => kind.startsWith('distance-')).map(({ kind, detail }) => ({ kind, detail }))
const changedFrom = (read: number, sent: number) => [
  { kind: 'distance-changed', detail: { fields: [{ field: 'distance', read: String(read), sent: String(sent) }] } },
]
const NOT_MEASURED = [{ kind: 'distance-not-measured' }]
const waysLeft = async () =>
  (await superDb.select().from(mileageWay).where(eq(mileageWay.companyId, acme.id))).map(({ id }) => id)

async function sendAlone(...ids: string[]): Promise<string> {
  const reportId = randomUUID()
  await ok(olga, 'POST', '/reports', { id: reportId, title: 'Customers', expenseIds: ids })
  await submit(reportId)
  return reportId
}
const versionOf = async (id: string) =>
  (await superDb.select({ version: report.version }).from(report).where(eq(report.id, id)))[0]?.version ?? 0
const submit = async (id: string) =>
  ok(olga, 'POST', `/reports/${id}/submit`, { version: await versionOf(id), explanations: [] })
const expenseIn = async (who: Colleague, reportId: string, id: string) =>
  (await ok(who, 'GET', `/reports/${reportId}`)).expenses.find((each: { id: string }) => each.id === id)

describe('a trip', () => {
  test('says which way its distance comes from, wherever it is shown, and is paid as any other', async () => {
    const wayId = await wayOf(olga)
    const made = await newTrip({ measured: { wayId, bothWays: false } })
    const measured = {
      ...{ wayId, bothWays: false, metres: METRES },
      ...{ provider: 'Geoapify', measuredAt: expect.stringMatching(/^2\d{3}-.*Z$/) },
    }
    expect(made).toMatchObject({ metres: METRES, measured, findings: [] })
    expect((await shown(made.id)).trip).toMatchObject({ metres: METRES, measured })
    const typed = await newTrip({ measured: null })
    expect(typed.measured).toBeNull()
    expect(typed.amount).toBe(made.amount)

    const reportId = await sendAlone(made.id)
    const sent = await expenseIn(acme.marc, reportId, made.id)
    expect(sent.trip).toMatchObject({ measured })
    expect(marksOf(sent)).toEqual([])
  })

  test('counts the way twice there and back', async () => {
    const measured = { wayId: await wayOf(olga), bothWays: true }
    const there = await newTrip({ measured, roundTrip: true })
    expect(there).toMatchObject({ metres: 2 * METRES, measured: { bothWays: true, metres: 2 * METRES }, findings: [] })
    expect(marksOf(await shown((await newTrip({ measured })).id))).toEqual(changedFrom(2 * METRES, METRES))
  })

  test('has the very places of its way, a vehicle of its kind, and a way of its own driver', async () => {
    const wayId = await wayOf(olga)
    const ofEli = await wayOf(acme.eli)
    const other = await reportCompany(superDb, server.call)
    await giveKey(other)
    const elsewhere = await wayOf(other.olga)
    const bicycle = await addVehicle(olga, 'bicycle')
    const wrong: object[] = [
      { from: 'Bern' },
      { to: `${LAUSANNE}, Switzerland` },
      { from: LAUSANNE, to: BERN },
      { vehicleId: bicycle },
      ...[ofEli, elsewhere, randomUUID()].map((id) => ({ measured: { wayId: id, bothWays: false } })),
    ]
    for (const input of wrong) {
      const trip = tripWith({ measured: { wayId, bothWays: false }, ...input })
      expect(await ask(olga, 'POST', '/mileage', trip), JSON.stringify(input)).toEqual(refused(422, 'UNKNOWN_WAY'))
    }
    // Neither the metres nor anything else of a way can be sent.
    const forged = tripWith({ measured: { wayId, bothWays: false, metres: 1 } })
    expect(await ask(olga, 'POST', '/mileage', forged)).toEqual(refused(400, 'INVALID_REQUEST'))

    // The database refuses it by itself too, and shows the ways of the company alone.
    const { id } = await newTrip()
    for (const [way, code] of [
      [ofEli, '23503'],
      [elsewhere, '23503'],
    ] as const) {
      const move = withCompany(server.deps.db, acme.id, (tx) =>
        tx.update(mileageTrip).set({ wayId: way }).where(eq(mileageTrip.expenseId, id)),
      )
      expect(await move.catch(errorCode)).toBe(code)
    }
    const seen = await withCompany(server.deps.db, acme.id, (tx) => tx.select().from(mileageWay))
    expect(new Set(seen.map(({ companyId }) => companyId))).toEqual(new Set([acme.id]))
  })
})

describe('a change', () => {
  test('of anything else keeps the way, and one of a place or of the kind of vehicle loses it', async () => {
    const { id, measured } = await newTrip()
    const other = await addVehicle(olga)
    for (const kept of [
      { note: 'To the customer' },
      { spentOn: '2026-12-02' },
      { vehicleId: other },
      { from: BERN, to: LAUSANNE },
      { metres: 120_000 },
    ]) {
      expect((await change(id, kept)).body, JSON.stringify(kept)).toMatchObject({ measured })
    }
    expect(marksOf(await shown(id))).toEqual(changedFrom(METRES, 120_000))
    expect((await change(id, { from: 'Bern' })).body).toMatchObject({ measured: null, metres: 120_000 })
    expect(marksOf(await shown(id))).toEqual(NOT_MEASURED)

    const { wayId } = measured
    const again = { from: BERN, metres: METRES, measured: { wayId, bothWays: false } }
    expect((await change(id, again)).body).toMatchObject({ measured: { wayId }, findings: [] })
    expect((await change(id, { vehicleId: await addVehicle(olga, 'motorcycle') })).body.measured).toBeNull()
  })

  test('can take the way away or name another one, which has to fit', async () => {
    const { id } = await newTrip()
    expect((await change(id, { measured: null })).body.measured).toBeNull()
    maps.reply = measures({ distance: 160_000, time: 6_000 })
    const wayId = await wayOf(olga, { to: 'airport' })
    const measured = { wayId, bothWays: false }
    expect(await change(id, { measured })).toEqual(refused(422, 'UNKNOWN_WAY'))
    expect((await change(id, { measured, to: GENEVA })).body).toMatchObject({ to: GENEVA, measured: { wayId } })
    // A category is changed where every expense is.
    const { version } = await shown(id)
    const noted = await ok(olga, 'PATCH', `/expenses/${id}`, { version, note: 'With Paul' })
    expect(noted.trip).toMatchObject({ measured: { wayId } })
  })
})

describe('the marks', () => {
  test('tell both distances to the driver, to whoever approves and to accounting, as they were when it was sent', async () => {
    const { id } = await newTrip({ metres: 110_000 })
    const marks = changedFrom(METRES, 110_000)
    expect(marksOf(await shown(id))).toEqual(marks)
    const reportId = await sendAlone(id)
    // Neither the end of the service nor that of the way changes what was sent.
    await ok(acme.adam, 'DELETE', '/maps/key')
    for (const who of [olga, acme.marc]) expect(marksOf(await expenseIn(who, reportId, id))).toEqual(marks)
    await ok(acme.marc, 'POST', `/approvals/${reportId}/approve`, { version: await versionOf(reportId) })
    const { expenses } = await ok(acme.alan, 'GET', '/review')
    expect(marksOf(expenses.find((each: { id: string }) => each.id === id))).toEqual(marks)
  })

  test('say that a distance was typed where a service works, and nothing where none does', async () => {
    const typed = await newTrip({ measured: undefined, from: 'Bern' })
    expect(marksOf(await shown(typed.id))).toEqual(NOT_MEASURED)
    await ok(acme.adam, 'DELETE', '/maps/key')
    expect(marksOf(await shown(typed.id))).toEqual([])
    const before = await newTrip({ measured: null, from: 'Bern' })
    const inReport = await sendAlone(before.id)

    // The service comes back. What was typed while there was none is not held against anybody.
    await giveKey()
    const older = await newTripWithoutService()
    expect(marksOf(await shown(older))).toEqual([])
    expect(marksOf(await expenseIn(acme.marc, inReport, before.id))).toEqual([])
    expect((await change(older, { note: 'Same trip' })).status).toBe(200)
    expect(marksOf(await shown(older))).toEqual([])
    expect((await change(older, { metres: 90_000 })).status).toBe(200)
    expect(marksOf(await shown(older))).toEqual(NOT_MEASURED)

    const sent = await sendAlone(typed.id)
    expect(marksOf(await expenseIn(acme.marc, sent, typed.id))).toEqual(NOT_MEASURED)
  })

  test('of a round that was sent back stay with it, and the trip can be corrected', async () => {
    const { id, measured } = await newTrip({ metres: 110_000 })
    const reportId = await sendAlone(id)
    const version = await versionOf(reportId)
    await ok(acme.marc, 'POST', `/approvals/${reportId}/refuse`, { version, reason: 'Why so far?' })
    expect((await change(id, { metres: METRES })).body).toMatchObject({ measured })
    expect(marksOf(await shown(id))).toEqual([])
    // Whoever refused it sees what they were sent.
    const seen = await expenseIn(acme.marc, reportId, id)
    expect(seen.trip).toMatchObject({ metres: 110_000, measured })
    expect(marksOf(seen)).toEqual(changedFrom(METRES, 110_000))
    await submit(reportId)
    expect(marksOf(await expenseIn(acme.marc, reportId, id))).toEqual([])
  })
})

/** A trip that was typed while the company had no key. */
async function newTripWithoutService(): Promise<string> {
  const set = (state: 'off' | 'working') =>
    superDb.update(mapsSettings).set({ state }).where(eq(mapsSettings.companyId, acme.id))
  await set('off')
  const { id } = await newTrip({ measured: null, from: 'Bern' })
  await set('working')
  return id
}

describe('a way', () => {
  test('goes with the last trip that has it, and stays with one that was sent', async () => {
    const [one, two] = [await newTrip(), await newTrip()]
    const { wayId } = one.measured
    expect(two.measured.wayId).toBe(wayId)
    await ok(olga, 'DELETE', `/expenses/${one.id}`)
    expect(await waysLeft()).toEqual([wayId])
    await ok(olga, 'DELETE', `/expenses/${two.id}`)
    expect(await waysLeft()).toEqual([])

    const sent = await newTrip()
    const reportId = await sendAlone(sent.id)
    const version = await versionOf(reportId)
    await ok(acme.marc, 'POST', `/approvals/${reportId}/refuse`, { version, reason: 'Not this one' })
    // It was sent, so it is withdrawn and not deleted.
    await ok(olga, 'DELETE', `/expenses/${sent.id}`)
    expect(await waysLeft()).toEqual([sent.measured.wayId])
  })

  test('that a trip uses is given again for ninety days, and then measured anew', async () => {
    const { measured } = await newTrip()
    const age = (days: number) =>
      superDb
        .update(mileageWay)
        .set({ measuredAt: sql`now() - make_interval(days => ${days})` })
        .where(eq(mileageWay.companyId, acme.id))
    await age(89)
    expect(await wayOf(olga)).toBe(measured.wayId)
    await age(90)
    maps.reply = measures({ distance: 99_960, time: 60 })
    expect(await wayOf(olga)).not.toBe(measured.wayId)
    expect(await waysLeft()).toHaveLength(2)
  })
})

describe('without a text', () => {
  const lastPlaces = async (who = olga, text?: string) =>
    (await ok(who, 'POST', '/mileage/places', { text, language: 'en' })).places

  test('the places of the last trips are proposed, and nobody is asked', async () => {
    expect(await lastPlaces()).toEqual([])
    await newTrip()
    await newTrip({ measured: null, from: 'My house', to: 'My office' })
    const toAirport = { wayId: await wayOf(olga, { from: 'station', to: 'airport' }), bothWays: false }
    await newTrip({ from: LAUSANNE, to: GENEVA, measured: toAirport })
    maps.asked.length = 0
    const found = await lastPlaces()
    // From the last trip. Of a place that was only typed, nobody knows where it is.
    expect(found.map(({ text }: { text: string }) => text)).toEqual([LAUSANNE, GENEVA, BERN])
    expect(found[0]).toMatchObject({ name: 'Place de la Gare 9', detail: '1003 Lausanne' })
    expect(await lastPlaces(olga, 'La')).toHaveLength(3)
    expect(await lastPlaces(acme.eli)).toEqual([])
    expect(maps.asked).toEqual([])
    // They measure as those that were searched for, and are the same places.
    const body = { from: found[2].place, to: found[0].place, vehicleKind: 'car' }
    expect(await ok(olga, 'POST', '/mileage/ways', body)).toMatchObject({ from: BERN, to: LAUSANNE })
    expect(maps.asked).toEqual([])
  })

  test('there are eight of them at most', async () => {
    const places = Array.from({ length: 10 }, (_, n) => `Dorfstrasse ${n}, 3000 Bern`)
    for (const place of places) {
      const [wayId] = [randomUUID()]
      await superDb.insert(mileageWay).values({
        ...{ id: wayId, companyId: acme.id, ownerId: olga.id, vehicleKind: 'car' as const, provider: 'Geoapify' },
        ...{ fromPlace: place, fromLat: 46.9, fromLon: 7.4, toPlace: BERN, toLat: 46.94657, toLon: 7.44414 },
        ...{ metres: 5_000, minutes: 9, hasFerry: false, hasToll: false },
      })
      await newTrip({ from: place, to: BERN, metres: 5_000, measured: { wayId, bothWays: false } })
    }
    const found = await lastPlaces()
    expect(found.map(({ text }: { text: string }) => text)).toEqual([BERN, ...places.slice(3).reverse()])
  })

  test('nothing is proposed where no service works', async () => {
    await newTrip()
    await ok(acme.adam, 'DELETE', '/maps/key')
    expect(await ask(olga, 'POST', '/mileage/places', { language: 'en' })).toEqual(refused(409, 'MAPS_OFF'))
  })
})
