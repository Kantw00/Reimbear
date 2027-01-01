import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { rateLimit } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { mileageTrip, notice, report, reportSubmission } from '../src/db/expense-schema.ts'
import { companySettings } from '../src/db/schema.ts'
import { seedCategory } from './support/expenses.ts'
import { type FakeMaps, finds, MAPS_KEY, startFakeMaps, useMaps } from './support/maps-provider.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { answerOf, type Colleague, type ReportCompany, refused, reportCompany } from './support/report-company.ts'
import { startTestServer } from './support/server.ts'
import { unzip } from './support/zip.ts'

// A company that counts in miles: what is typed, paid, shown and kept of a trip, and what a change of the unit does.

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

const IN_US = { country: 'US', currency: 'USD', timeZone: 'America/New_York', distanceUnit: 'mile' } as const
const FIRST = '2026-01-01'
const DAY = '2026-12-01'

const ask = (who: Colleague, method: string, url: string, body?: object) => answerOf(who.call(method, url, body))
async function ok(who: Colleague, method: string, url: string, body?: object) {
  const answer = await ask(who, method, url, body)
  expect(answer.status, `${method} ${url} ${JSON.stringify(answer.body)}`).toBeLessThan(300)
  return answer.body
}

const setRate = (input: object, who = acme.adam) =>
  ask(who, 'PUT', '/mileage/rates', { vehicleKind: 'car', fromDay: FIRST, ...input })
const chooseUnit = (distanceUnit: 'km' | 'mile') =>
  ok(acme.adam, 'PATCH', '/companies/current/settings', { distanceUnit })

beforeEach(async () => {
  maps.reply = finds
  // Every request comes from one address here.
  await superDb.delete(rateLimit)
  acme = await reportCompany(superDb, server.call)
  olga = acme.olga
  await superDb.update(companySettings).set(IN_US).where(eq(companySettings.companyId, acme.id))
  car = randomUUID()
  await ok(olga, 'POST', '/vehicles', { id: car, name: 'Mine', registration: 'NY 1', kind: 'car' })
  categoryId = await seedCategory(superDb, acme.id)
})

const tripWith = (input: object) => ({
  ...{ id: randomUUID(), spentOn: DAY, vehicleId: car, from: 'Albany', to: 'Buffalo', categoryId },
  ...input,
})
const newTrip = (input: object) => ok(olga, 'POST', '/mileage', tripWith(input))
const shown = (id: string) => ok(olga, 'GET', `/expenses/${id}`)
const change = async (id: string, changes: object) => {
  const { version } = await shown(id)
  return ok(olga, 'PATCH', `/mileage/${id}`, { version, ...changes })
}
const storedTrip = async (id: string) =>
  (await superDb.select().from(mileageTrip).where(eq(mileageTrip.expenseId, id)))[0]
const versionOf = async (id: string) =>
  (await superDb.select({ version: report.version }).from(report).where(eq(report.id, id)))[0]?.version ?? 0
const submit = async (id: string) =>
  ok(olga, 'POST', `/reports/${id}/submit`, { version: await versionOf(id), explanations: [] })
async function send(...ids: string[]): Promise<string> {
  const reportId = randomUUID()
  await ok(olga, 'POST', '/reports', { id: reportId, title: 'Customers', expenseIds: ids })
  await submit(reportId)
  return reportId
}
const inReport = async (who: Colleague, reportId: string, id: string) =>
  (await ok(who, 'GET', `/reports/${reportId}`)).expenses.find((each: { id: string }) => each.id === id)
/** The distance of an answer, which has no miles when it is in kilometres. */
const distanceIn = ({ metres, hundredthsOfMile = null }: { metres: number; hundredthsOfMile?: number | null }) => ({
  metres,
  hundredthsOfMile,
})

describe('a trip in miles', () => {
  // The standard mileage rate of the United States for 2027:
  // https://www.irs.gov/newsroom/irs-sets-an-increase-in-the-business-standard-mileage-rate-to-765-cents-per-mile-for-2027
  beforeEach(async () => {
    expect((await setRate({ perMile: '0.765' })).status).toBe(200)
  })

  test('of 100 miles at USD 0.765 is USD 76.50, wherever it is shown', async () => {
    const hundredMiles = { metres: 160_934, hundredthsOfMile: 10_000 }
    const estimate = { vehicleId: car, spentOn: DAY, hundredthsOfMile: 10_000 }
    expect(await ok(olga, 'POST', '/mileage/estimate', estimate)).toEqual({
      ...{ amount: 7_650, currency: 'USD', metresBefore: 0, year: null },
      rule: { kind: 'rate', perMile: '0.765', currency: 'USD', includesFuel: null, roundsUpKilometre: false },
    })
    const made = await newTrip({ hundredthsOfMile: 10_000 })
    expect(made).toMatchObject({ amount: 7_650, currency: 'USD', ...hundredMiles })
    expect((await shown(made.id)).trip).toMatchObject(hundredMiles)

    const reportId = await send(made.id)
    for (const who of [olga, acme.marc]) {
      const { amount, trip } = await inReport(who, reportId, made.id)
      expect({ amount, ...trip }).toMatchObject({ amount: 7_650, ...hundredMiles })
    }
    await ok(acme.marc, 'POST', `/approvals/${reportId}/approve`, { version: await versionOf(reportId) })
    const { expenses } = await ok(acme.alan, 'GET', '/review')
    expect(expenses).toMatchObject([{ id: made.id, companyAmount: 7_650, trip: hundredMiles }])

    const [sent] = await superDb.select().from(reportSubmission).where(eq(reportSubmission.reportId, reportId))
    expect(sent?.content).toMatchObject({ expenses: [{ trip: hundredMiles }] })
  })

  test('counts twice there and back, and can be changed', async () => {
    // 60.5 miles x 0.765 = 46.2825
    const made = await newTrip({ hundredthsOfMile: 3_025, roundTrip: true })
    expect(made).toMatchObject({ amount: 4_628, hundredthsOfMile: 6_050, metres: 97_365 })
    // 12.34 x 0.765 = 9.4401
    expect(await change(made.id, { hundredthsOfMile: 1_234 })).toMatchObject({ amount: 944, hundredthsOfMile: 1_234 })
    expect(await change(made.id, { note: 'Visit' })).toMatchObject({ amount: 944, hundredthsOfMile: 1_234 })
  })

  test('is understood from a client that knows only kilometres', async () => {
    // 62.14 x 0.765 = 47.5371
    const made = await newTrip({ metres: 100_000 })
    expect(made).toMatchObject({ amount: 4_754, metres: 100_000, hundredthsOfMile: 6_214 })
  })

  test('says how far it is once, within what a trip can be', async () => {
    const wrong: object[] = [
      {},
      { metres: 1_609, hundredthsOfMile: 100 },
      ...[0, 9, 1_242_701, 12.5, '100', null].map((hundredthsOfMile) => ({ hundredthsOfMile })),
    ]
    for (const input of wrong) {
      const why = JSON.stringify(input)
      expect(await ask(olga, 'POST', '/mileage', tripWith(input)), why).toEqual(refused(400, 'INVALID_REQUEST'))
      const estimate = { vehicleId: car, spentOn: DAY, ...input }
      expect(await ask(olga, 'POST', '/mileage/estimate', estimate), why).toEqual(refused(400, 'INVALID_REQUEST'))
    }
    await newTrip({ hundredthsOfMile: 10 })
    await newTrip({ hundredthsOfMile: 1_242_700 })
  })

  test('that is entered twice is found', async () => {
    const [one, two] = [await newTrip({ hundredthsOfMile: 3_025 }), await newTrip({ hundredthsOfMile: 3_025 })]
    const other = await newTrip({ hundredthsOfMile: 3_030 })
    const twinsOf = async (id: string) =>
      (await shown(id)).findings
        .filter(({ kind }: { kind: string }) => kind === 'duplicate')
        .map(({ otherExpenseId }: { otherExpenseId: string }) => otherExpenseId)
    expect(await twinsOf(one.id)).toEqual([two.id])
    expect(await twinsOf(other.id)).toEqual([])
  })

  test('is in the data that its driver downloads, as it was typed', async () => {
    const { id } = await newTrip({ hundredthsOfMile: 3_025 })
    await send(id)
    const { rawPayload } = await olga.call('POST', '/privacy/export')
    const data = JSON.parse(unzip(rawPayload).get('data.json')?.toString('utf8') ?? '')
    const trip = { metres: 48_683, hundredthsOfMile: 3_025 }
    expect(data.expenses).toMatchObject([{ trip }])
    expect(data.reports).toMatchObject([{ submissions: [{ expenses: [{ trip }] }] }])
    expect(data.about).toContain('hundredths of a mile')
  })
})

describe('a measured way', () => {
  const wayBetween = async () => {
    const place = async (text: string) =>
      (await ok(olga, 'POST', '/mileage/places', { text, language: 'en' })).places[0].place
    const [from, to] = [await place('parliament'), await place('station')]
    return ok(olga, 'POST', '/mileage/ways', { from, to, vehicleKind: 'car' })
  }
  const marksOf = ({ findings }: { findings: { kind: string; detail?: object }[] }) =>
    findings.filter(({ kind }) => kind.startsWith('distance-')).map(({ kind, detail }) => ({ kind, detail }))

  test('is turned into miles once, at the end, and is not taken for a changed one', async () => {
    await setRate({ perMile: '0.765' })
    await ok(acme.adam, 'PUT', '/maps/key', { key: MAPS_KEY })
    const { id: wayId, metres, from, to } = await wayBetween()
    expect(metres).toBe(101_300)
    const places = { from, to, measured: { wayId, bothWays: true } }

    // 202.6 km are 125.8898 miles. Twice 62.94 would be a hundredth less.
    const taken = await newTrip({ ...places, metres: 202_600 })
    expect(taken).toMatchObject({ metres: 202_600, hundredthsOfMile: 12_589, measured: { metres: 202_600 } })
    // 125.89 x 0.765 = 96.30585
    expect(taken.amount).toBe(9_631)
    const typed = await newTrip({ ...places, hundredthsOfMile: 12_589 })
    for (const { id } of [taken, typed]) expect(marksOf(await shown(id))).toEqual([])

    const longer = await newTrip({ ...places, hundredthsOfMile: 13_000 })
    const mark = {
      kind: 'distance-changed',
      detail: { fields: [{ field: 'distance', read: '202600', sent: '209215' }] },
    }
    expect(marksOf(await shown(longer.id))).toEqual([mark])
    const reportId = await send(longer.id)
    expect(marksOf(await inReport(acme.marc, reportId, longer.id))).toEqual([mark])
    // A change of something else keeps the way and the distance.
    expect(await change(taken.id, { note: 'Visit' })).toMatchObject({ metres: 202_600, hundredthsOfMile: 12_589 })
    expect(await change(taken.id, { hundredthsOfMile: 12_589 })).toMatchObject({ metres: 202_600 })
  })
})

describe('a rate by the mile', () => {
  const rates = (who = acme.adam) => ok(who, 'GET', '/mileage/rates')

  test('is listed as one, and is no way back to an official rate', async () => {
    const set = await setRate({ perMile: '0.725' })
    const rate = { vehicleKind: 'car', fromDay: FIRST, perKm: null, perMile: '0.725' }
    expect(set).toEqual({ status: 200, body: { id: set.body.id, ...rate } })
    expect(await rates()).toMatchObject({
      rates: [{ id: set.body.id, ...rate }],
      changes: [{ before: null, after: '0.725', afterUnit: 'mile' }],
    })
    expect(await ok(olga, 'GET', `/mileage/options?day=${DAY}`)).toMatchObject({
      source: 'company',
      options: [{ id: null, vehicle: 'car', rule: { kind: 'rate', perMile: '0.725' } }],
    })
    // The same amount by the kilometre is another rate.
    await setRate({ perKm: '0.725' })
    const { rates: listed, changes } = await rates()
    expect(listed).toMatchObject([{ perKm: '0.725' }])
    expect(listed[0]).not.toHaveProperty('perMile')
    expect(changes[0]).toMatchObject({ before: '0.725', beforeUnit: 'mile', after: '0.725' })
    expect(changes[0]).not.toHaveProperty('afterUnit')
  })

  test('is one rate, and is not changed when another one counts by now', async () => {
    const wrong = [{}, { perKm: '0.5', perMile: '0.8' }, { perMile: '0' }, { perMile: '0,8' }, { perMile: '0.12345' }]
    for (const input of wrong) {
      expect(await setRate(input), JSON.stringify(input)).toEqual(refused(400, 'INVALID_REQUEST'))
    }
    // Nothing official is there to go back to.
    expect(await setRate({ perMile: null })).toEqual(refused(422, 'MILEAGE_RATE_MISSING'))

    const { id } = (await setRate({ perMile: '0.70', expectedPerKm: null })).body
    const CHANGED = refused(409, 'CHANGED_MEANWHILE')
    expect(await setRate({ perMile: '0.80', expectedPerMile: '0.71' })).toEqual(CHANGED)
    expect(await setRate({ perMile: '0.80', expectedPerKm: '0.70' })).toEqual(CHANGED)
    // A page from before there were miles takes it for the official rate.
    expect(await setRate({ perKm: '0.80', expectedPerKm: null })).toEqual(CHANGED)
    expect((await setRate({ perKm: null, perMile: '0.80', expectedPerMile: '0.7' })).status).toBe(200)

    const remove = (query: string) => ask(acme.adam, 'DELETE', `/mileage/rates/${id}?${query}`)
    for (const query of ['expectedPerKm=official', 'expectedPerKm=0.80', 'expectedPerMile=0.70']) {
      expect(await remove(query), query).toEqual(CHANGED)
    }
    expect((await remove('expectedPerMile=0.8')).status).toBe(204)
    expect((await rates()).changes[0]).toMatchObject({ before: '0.80', beforeUnit: 'mile', after: null })
  })

  test('is told with its unit to the others who may change it', async () => {
    await setRate({ perMile: '0.70' })
    await setRate({ perMile: '0.80' })
    const told = await superDb.select().from(notice).where(eq(notice.userId, acme.marc.id)).orderBy(notice.createdAt)
    expect(told.map(({ data }) => data)).toMatchObject([
      { after: '0.70', afterUnit: 'mile' },
      { before: '0.70', beforeUnit: 'mile', after: '0.80', afterUnit: 'mile' },
    ])
  })
})

describe('when a company changes its unit', () => {
  test('what was sent keeps its unit, its rate and its amount, and a draft follows', async () => {
    await setRate({ perMile: '0.765' })
    const [sent, back, draft] = [
      await newTrip({ hundredthsOfMile: 10_000 }),
      await newTrip({ hundredthsOfMile: 2_010, to: 'Utica' }),
      await newTrip({ hundredthsOfMile: 3_025, to: 'Troy' }),
    ]
    const [inSent, inBack] = [await send(sent.id), await send(back.id)]
    const version = await versionOf(inBack)
    await ok(acme.marc, 'POST', `/approvals/${inBack}/refuse`, { version, reason: 'Why Utica?' })
    const seen = async () => [
      (await inReport(acme.marc, inSent, sent.id)).trip,
      (await inReport(acme.marc, inBack, back.id)).trip,
    ]
    const before = await seen()

    await chooseUnit('km')
    await setRate({ perKm: '0.50', expectedPerMile: '0.765' })
    expect(await seen()).toEqual(before)
    expect((await shown(sent.id)).trip).toMatchObject({ hundredthsOfMile: 10_000 })
    expect(await storedTrip(sent.id)).toMatchObject({ hundredthsOfMile: 10_000, rule: { perMile: '0.765' } })
    expect(await inReport(acme.marc, inSent, sent.id)).toMatchObject({ amount: 7_650 })

    // What is not sent is shown in kilometres, in the list and in the report that came back.
    expect(distanceIn((await shown(draft.id)).trip)).toEqual({ metres: 48_683, hundredthsOfMile: null })
    expect(distanceIn((await inReport(olga, inBack, back.id)).trip)).toEqual({ metres: 32_348, hundredthsOfMile: null })
    // 48.683 x 0.50 = 24.3415, and 32.348 x 0.50 = 16.174
    const inDraft = await send(draft.id)
    const paid = await inReport(acme.marc, inDraft, draft.id)
    expect({ amount: paid.amount, ...distanceIn(paid.trip) }).toEqual({
      ...{ amount: 2_434, metres: 48_683, hundredthsOfMile: null },
    })
    expect((await submit(inBack)).changedAmounts).toEqual([{ expenseId: back.id, from: 1_538, to: 1_617 }])
    expect(await storedTrip(back.id)).toMatchObject({ hundredthsOfMile: null, rule: { perKm: '0.50' } })
  })

  test('nothing is lost when it goes back, and a rate pays by its own unit', async () => {
    await chooseUnit('km')
    await setRate({ perKm: '0.50' })
    const { id } = await newTrip({ metres: 48_500 })
    await chooseUnit('mile')
    expect((await shown(id)).trip).toMatchObject({ metres: 48_500, hundredthsOfMile: 3_014 })
    // Saved as the page has it now, in miles, it is still the same trip.
    const saved = await change(id, { hundredthsOfMile: 3_014 })
    expect(saved).toMatchObject({ amount: 2_425, metres: 48_500, hundredthsOfMile: 3_014 })
    await chooseUnit('km')
    expect(distanceIn((await shown(id)).trip)).toEqual({ metres: 48_500, hundredthsOfMile: null })

    // A page that is open since before still sends miles: 30.14 miles are 48.506 km, but this trip had 48.5.
    expect(distanceIn(await change(id, { hundredthsOfMile: 3_014 }))).toEqual({
      metres: 48_500,
      hundredthsOfMile: null,
    })
    await setRate({ perMile: '0.765', fromDay: '2026-06-01' })
    // 48.5 km / 1.609344 x 0.765 = 23.0544…
    expect(await change(id, { metres: 48_500 })).toMatchObject({ amount: 2_305 })
    expect(await storedTrip(id)).toMatchObject({ metres: 48_500, hundredthsOfMile: null })
  })

  test('a draft that is shorter than what can be typed in miles is saved by its metres', async () => {
    await chooseUnit('km')
    await setRate({ perKm: '0.50' })
    const { id } = await newTrip({ metres: 100 })
    await chooseUnit('mile')
    expect((await shown(id)).trip).toMatchObject({ metres: 100, hundredthsOfMile: 6 })
    expect(await change(id, { metres: 100 })).toMatchObject({ amount: 5, metres: 100, hundredthsOfMile: 6 })
  })

  test('the place of a trip on a yearly scale stays', async () => {
    await superDb
      .update(companySettings)
      .set({ country: 'FR', currency: 'EUR', timeZone: null, distanceUnit: 'km' })
      .where(eq(companySettings.companyId, acme.id))
    const vehicleId = randomUUID()
    const french = { id: vehicleId, name: 'Mine', registration: 'AB-123-CD', kind: 'car', optionId: 'car-5-cv' }
    await ok(olga, 'POST', '/vehicles', french)
    const [one, two] = [
      await newTrip({ vehicleId, metres: 4_900_000 }),
      await newTrip({ vehicleId, metres: 200_000, spentOn: '2026-12-02' }),
    ]
    const first = await send(one.id)
    await send(two.id)
    await ok(acme.marc, 'POST', `/approvals/${first}/refuse`, { version: await versionOf(first), reason: 'Why?' })
    await chooseUnit('mile')
    expect((await submit(first)).changedAmounts).toEqual([])
    // 4,900 km x 0.636
    expect(await inReport(acme.marc, first, one.id)).toMatchObject({
      ...{ amount: 311_640, trip: { metres: 4_900_000, hundredthsOfMile: 304_472 } },
    })
    expect(await storedTrip(one.id)).toMatchObject({ metresBefore: 0 })
  })
})
