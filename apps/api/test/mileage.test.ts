import { randomUUID } from 'node:crypto'
import { type Role, todayIn } from '@reimbear/core'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { membership } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { expense, expenseLine, mileageTrip, notice, project, settingChange, vehicle } from '../src/db/expense-schema.ts'
import { auditEvent } from '../src/db/schema.ts'
import { changeRate, deleteRate } from '../src/mileage/rates.ts'
import { seedCategory, seedExpense, seedReport } from './support/expenses.ts'
import { companyIn, driver, type Person } from './support/mileage.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { countEvents } from './support/rows.ts'
import { startTestServer } from './support/server.ts'

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let france: Awaited<ReturnType<typeof companyIn>>
let ada: Person & ReturnType<typeof driver>
let ben: Person & ReturnType<typeof driver>
let car: string

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database)
  france = await companyIn(superDb, 'FR')
  ada = await personIn(france)
  ben = await personIn(france)
  car = await ada.addVehicle()
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

const personIn = async (company: typeof france, ...roles: Role[]) => {
  const person = await company.person('Ada', roles.length > 0 ? roles : ['employee'])
  return { ...person, ...driver(server, superDb, person) }
}

const refused = (status: number, code: string) => ({ status, body: { code } })
const trip = (input: object = {}) => ({
  id: randomUUID(),
  spentOn: '2026-03-02',
  vehicleId: car,
  from: 'Lyon',
  to: 'Paris',
  metres: 100_000,
  ...input,
})

describe('a vehicle', () => {
  test('is added once, listed to its owner alone, and changed', async () => {
    const eve = await personIn(france)
    const id = randomUUID()
    const body = { id, name: 'My car', registration: 'AB-123-CD', kind: 'car', optionId: 'car-5-cv', electric: false }
    const stored = { ...body, archived: false }
    expect(await eve.send('POST', '/vehicles', body)).toEqual({ status: 201, body: stored })
    expect(await eve.send('POST', '/vehicles', body)).toEqual({ status: 200, body: stored })
    expect(await ben.send('POST', '/vehicles', body)).toEqual(refused(409, 'ID_ALREADY_USED'))
    expect(await eve.send('GET', '/vehicles')).toEqual({ status: 200, body: { vehicles: [stored] } })
    expect((await ben.send('GET', '/vehicles')).body.vehicles).toEqual([])

    const changes = { registration: 'EF-456-GH', electric: true, archived: true }
    expect(await ben.send('PATCH', `/vehicles/${id}`, changes)).toEqual(refused(404, 'NOT_FOUND'))
    const changed = { status: 200, body: { ...stored, ...changes } }
    expect(await eve.send('PATCH', `/vehicles/${id}`, changes)).toEqual(changed)
    // The same again changes nothing, and leaves no event.
    expect(await eve.send('PATCH', `/vehicles/${id}`, changes)).toEqual(changed)
    const events = await superDb.select().from(auditEvent).where(eq(auditEvent.targetId, id)).orderBy(auditEvent.seq)
    expect(events.map(({ action, actorId, data }) => ({ action, actorId, data }))).toEqual([
      { action: 'vehicle.created', actorId: eve.id, data: { optionId: 'car-5-cv', electric: false } },
      {
        action: 'vehicle.changed',
        actorId: eve.id,
        data: {
          fields: ['registration', 'electric', 'archived'],
          before: { optionId: 'car-5-cv', electric: false },
          after: { optionId: 'car-5-cv', electric: true },
        },
      },
    ])
  })

  test('is on a line of the scale for its own kind', async () => {
    const add = (input: object) =>
      ada.send('POST', '/vehicles', { id: randomUUID(), name: 'x', registration: 'x', kind: 'car', ...input })
    expect(await add({ optionId: 'car-9-cv' })).toEqual(refused(422, 'MILEAGE_OPTION_UNKNOWN'))
    expect(await add({ optionId: 'moped' })).toEqual(refused(422, 'MILEAGE_OPTION_UNKNOWN'))
    expect(await add({ optionId: null })).toMatchObject({ status: 201, body: { optionId: null, electric: false } })
    expect(await ada.send('PATCH', `/vehicles/${car}`, { optionId: 'moped' })).toEqual(
      refused(422, 'MILEAGE_OPTION_UNKNOWN'),
    )
  })

  test.each([
    { name: '\u202Eevil' },
    { name: '   ' },
    { registration: 'AB\n123' },
    { registration: 'x'.repeat(21) },
    { kind: 'boat' },
    { id: `urn:uuid:${randomUUID()}` },
    { ownerId: randomUUID() },
  ])('is refused with %j', async (input) => {
    const body = { id: randomUUID(), name: 'x', registration: 'x', kind: 'car', ...input }
    expect(await ada.send('POST', '/vehicles', body)).toEqual(refused(400, 'INVALID_REQUEST'))
  })
})

describe('the options', () => {
  test('are those of the country, with what the screen has to say of them', async () => {
    const { body } = await ada.send('GET', '/mileage/options?day=2026-03-02')
    expect(body).toMatchObject({ source: 'country', checked: false })
    expect(body.options).toHaveLength(9)
    expect(body.options[2]).toEqual({
      id: 'car-5-cv',
      vehicle: 'car',
      variant: '5-cv',
      system: null,
      purpose: 'any',
      source: 'country',
      rule: {
        kind: 'scale',
        currency: 'EUR',
        bands: [
          { upToKm: 5000, perKm: '0.636', plus: '0' },
          { upToKm: 20000, perKm: '0.357', plus: '1395' },
          { upToKm: null, perKm: '0.427', plus: '0' },
        ],
        includesFuel: true,
        roundsUpKilometre: false,
      },
      limits: { yearlyKm: null, monthlyAmount: null },
      knownUntil: null,
    })
  })

  test('say where a rate leaves the fuel out', async () => {
    const slovak = await personIn(await companyIn(superDb, 'SK'))
    const { body } = await slovak.send('GET', '/mileage/options?day=2026-03-02')
    expect(body.options[0]).toMatchObject({ rule: { kind: 'rate', includesFuel: false } })
  })

  test('are none in a country without any, until the company has its own rate', async () => {
    const italy = await companyIn(superDb, 'IT')
    const [employee, admin] = [await personIn(italy), await personIn(italy, 'admin')]
    const read = () => employee.send('GET', '/mileage/options?day=2026-03-02')
    expect((await read()).body).toEqual({ options: [], source: null, checked: false })
    await admin.send('PUT', '/mileage/rates', { vehicleKind: 'car', fromDay: '2026-03-02', perKm: '0.42' })
    expect((await read()).body).toMatchObject({
      source: 'company',
      options: [{ id: null, vehicle: 'car', source: 'company', rule: { perKm: '0.42', includesFuel: null } }],
    })
    expect((await employee.send('GET', '/mileage/options?day=2026-03-01')).body.source).toBeNull()
  })

  test.each(['', '?day=2026-02-30', '?day=0000-01-01'])('need a day: %s', async (query) => {
    expect(await ada.send('GET', `/mileage/options${query}`)).toEqual(refused(400, 'INVALID_REQUEST'))
  })
})

describe('an estimate', () => {
  const estimate = (person: typeof ada, input: object = {}) =>
    person.send('POST', '/mileage/estimate', { vehicleId: car, spentOn: '2026-03-02', metres: 6_000_000, ...input })

  test('is the amount that the trip would have, after those already submitted', async () => {
    const eve = await personIn(france)
    const vehicleId = await eve.addVehicle()
    expect(await estimate(eve, { vehicleId })).toMatchObject({
      status: 200,
      // 6,000 x 0.357 + 1,395 = 3,537
      body: { amount: 353_700, currency: 'EUR', metresBefore: 0, rule: { kind: 'scale', includesFuel: true } },
    })
    await eve.drive([vehicleId, '2026-02-02', 4_000])
    await eve.addTrip(vehicleId, '2026-02-03', 4_000) // A draft does not count.
    expect(await estimate(eve, { vehicleId, metres: 2_000_000 })).toMatchObject({
      body: { amount: 99_300, metresBefore: 4_000_000 },
    })
  })

  test('is refused for the vehicle of someone else, and without a rate', async () => {
    expect(await estimate(ben)).toEqual(refused(422, 'UNKNOWN_VEHICLE'))
    // Nothing is known of the French scale before 2024.
    expect(await estimate(ada, { spentOn: '2023-12-31' })).toEqual(refused(422, 'MILEAGE_RATE_MISSING'))
  })

  test('accepts a vehicle that was archived for the trip that has it, and for no other', async () => {
    const eve = await personIn(france)
    const vehicleId = await eve.addVehicle()
    const expenseId = await eve.addTrip(vehicleId, '2026-03-02', 100)
    const other = await eve.addTrip(await eve.addVehicle(), '2026-03-02', 100)
    await eve.send('PATCH', `/vehicles/${vehicleId}`, { archived: true })
    const input = { vehicleId, metres: 200_000 }
    // 200 x 0.636
    expect(await estimate(eve, { ...input, expenseId })).toMatchObject({ status: 200, body: { amount: 12_720 } })
    expect(await estimate(eve, input)).toEqual(refused(422, 'UNKNOWN_VEHICLE'))
    expect(await estimate(eve, { ...input, expenseId: other })).toEqual(refused(422, 'UNKNOWN_VEHICLE'))
    expect(await estimate(ben, { expenseId })).toEqual(refused(404, 'NOT_FOUND'))
  })

  test('counts a kilometre that was started in full, where the country says so', async () => {
    const slovak = await personIn(await companyIn(superDb, 'SK'))
    const { options } = (await slovak.send('GET', '/mileage/options?day=2026-03-02')).body
    const vehicleId = await slovak.addVehicle({ optionId: options[0].id })
    const [short, whole] = [
      await estimate(slovak, { vehicleId, metres: 1_100 }),
      await estimate(slovak, { vehicleId, metres: 2_000 }),
    ]
    expect(options[0].rule.roundsUpKilometre).toBe(true)
    expect(short.body.amount).toBe(whole.body.amount)
  })
})

describe('a trip', () => {
  test('is an expense in the currency of the company, with one line at 0% VAT', async () => {
    const categoryId = await seedCategory(superDb, france.id)
    const body = trip({ roundTrip: true, note: 'Two\nlines', categoryId })
    const stored = {
      id: body.id,
      version: 1,
      kind: 'mileage',
      reportId: null,
      spentOn: '2026-03-02',
      vehicleId: car,
      from: 'Lyon',
      to: 'Paris',
      // There and back.
      metres: 200_000,
      measured: null,
      note: 'Two\nlines',
      categoryId,
      projectId: null,
      country: 'FR',
      // 200 x 0.636
      amount: 12_720,
      currency: 'EUR',
      currencyDigits: 2,
      companyAmount: 12_720,
      rate: '1',
      rateSource: 'same',
      rateDay: null,
      datePrinted: null,
      missing: [],
      // More than ninety days ago. Nothing asks for a receipt.
      findings: [{ kind: 'max-delay', level: 'warn', otherExpenseId: null, explanation: null }],
    }
    expect(await ada.send('POST', '/mileage', body)).toEqual({ status: 201, body: stored })
    // Sent again, whatever else it says now: the draft answers what is stored.
    expect(await ada.send('POST', '/mileage', { ...body, metres: 5_000 })).toEqual({ status: 200, body: stored })
    const lines = await superDb.select().from(expenseLine).where(eq(expenseLine.expenseId, body.id))
    expect(lines.map(({ position, vatRate, gross, vat }) => [position, vatRate, gross, vat])).toEqual([
      [1, 0, 12_720, 0],
    ])
    const [row] = await superDb.select().from(mileageTrip).where(eq(mileageTrip.expenseId, body.id))
    expect(row).toMatchObject({ year: 2026, metresBefore: null, rule: null, ruleFrom: '2024-01-01' })
  })

  test('does not take the id of anything else', async () => {
    const purchase = await seedExpense(superDb, france.id, ada.id)
    const own = trip()
    await ada.send('POST', '/mileage', own)
    expect(await ada.send('POST', '/mileage', trip({ id: purchase }))).toEqual(refused(409, 'ID_ALREADY_USED'))
    const other = trip({ id: own.id, vehicleId: await ben.addVehicle() })
    expect(await ben.send('POST', '/mileage', other)).toEqual(refused(409, 'ID_ALREADY_USED'))
  })

  test('names only what its owner may use', async () => {
    const send = (input: object) => ada.send('POST', '/mileage', trip(input))
    const archived = await ada.addVehicle()
    await ada.send('PATCH', `/vehicles/${archived}`, { archived: true })
    expect(await send({ vehicleId: await ben.addVehicle() })).toEqual(refused(422, 'UNKNOWN_VEHICLE'))
    expect(await send({ vehicleId: archived })).toEqual(refused(422, 'UNKNOWN_VEHICLE'))
    expect(await send({ categoryId: randomUUID() })).toEqual(refused(422, 'UNKNOWN_CATEGORY'))
    expect(await send({ projectId: randomUUID() })).toEqual(refused(422, 'UNKNOWN_PROJECT'))
    const old = await seedCategory(superDb, france.id, { archivedAt: new Date() })
    expect(await send({ categoryId: old })).toEqual(refused(422, 'UNKNOWN_CATEGORY'))
    expect(await send({ reportId: await ben.newReport() })).toEqual(refused(422, 'UNKNOWN_REPORT'))
    const { id } = await seedReport(superDb, france.id, ada.id, { state: 'submitted', expenses: [{}] })
    expect(await send({ reportId: id })).toEqual(refused(409, 'REPORT_NOT_DRAFT'))
  })

  test('does not join a report that holds 500 expenses', async () => {
    const reportId = await ada.newReport()
    const rows = Array.from({ length: 500 }, () => ({
      companyId: france.id,
      ownerId: ada.id,
      reportId,
      kind: 'purchase' as const,
    }))
    await superDb.insert(expense).values(rows)
    expect(await ada.send('POST', '/mileage', trip({ reportId }))).toEqual(refused(422, 'REPORT_FULL'))
  })

  test('is not on a day that has begun nowhere on earth', async () => {
    const tomorrow = new Date(Date.now() + 24 * 60 * 60_000)
    const late = trip({ spentOn: todayIn('Pacific/Kiritimati', tomorrow) })
    expect(await ada.send('POST', '/mileage', late)).toEqual(refused(422, 'DATE_IN_FUTURE'))
    for (const zone of ['Europe/Paris', 'Pacific/Kiritimati'] as const) {
      const spentOn = todayIn(zone, new Date())
      expect(await ada.send('POST', '/mileage', trip({ spentOn }))).toMatchObject({ status: 201 })
    }
  })

  test('needs a rate: that of the only option, or the one of the vehicle', async () => {
    const swiss = await personIn(await companyIn(superDb, 'CH'))
    const vehicleId = await swiss.addVehicle({ optionId: null })
    expect((await swiss.send('POST', '/mileage', trip({ vehicleId }))).body.amount).toBe(7_500)
    const unknown = await ada.addVehicle({ optionId: null })
    expect(await ada.send('POST', '/mileage', trip({ vehicleId: unknown }))).toEqual(
      refused(422, 'MILEAGE_RATE_MISSING'),
    )
  })

  test('is refused when its amount rounds to nothing', async () => {
    // Latvia paid EUR 0.04 a kilometre in 2025: 100 metres are 0.4 cents.
    const latvian = await personIn(await companyIn(superDb, 'LV'))
    const vehicleId = await latvian.addVehicle({ optionId: null })
    const short = { vehicleId, spentOn: '2025-06-02' }
    expect(await latvian.send('POST', '/mileage', trip({ ...short, metres: 100 }))).toEqual(
      refused(400, 'INVALID_REQUEST'),
    )
    expect((await latvian.send('POST', '/mileage', trip({ ...short, metres: 200 }))).body.amount).toBe(1)
  })

  test.each([
    { metres: 0 },
    { metres: 50 },
    { metres: 20_000_001 },
    { metres: 1000.5 },
    { from: '' },
    { to: 'x'.repeat(201) },
    { note: 'a\u0000b' },
    { note: 'a\u202Eb' },
    { note: 'x'.repeat(501) },
    { spentOn: '2026-02-30' },
    { spentOn: '0000-01-01' },
    { amount: 1 },
  ])('is refused with %j', async (input) => {
    expect(await ada.send('POST', '/mileage', trip(input))).toEqual(refused(400, 'INVALID_REQUEST'))
  })
})

describe('a change of a trip', () => {
  test('is made from its current version, and calculates it again', async () => {
    const id = await ada.addTrip(car, '2026-03-02', 100)
    const change = (body: object) => ada.send('PATCH', `/mileage/${id}`, body)
    expect(await change({ version: 1, metres: 150_000, roundTrip: true, to: 'Nice' })).toMatchObject({
      status: 200,
      body: { version: 2, metres: 300_000, from: 'Lyon', to: 'Nice', amount: 19_080, companyAmount: 19_080 },
    })
    const lines = await superDb.select().from(expenseLine).where(eq(expenseLine.expenseId, id))
    expect(lines.map(({ gross }) => gross)).toEqual([19_080])
    expect(await change({ version: 1, note: 'x' })).toEqual(refused(409, 'CHANGED_MEANWHILE'))
    expect(await change({ version: 2, roundTrip: true })).toEqual(refused(400, 'INVALID_REQUEST'))
    expect(await change({ version: 2, vehicleId: await ben.addVehicle() })).toEqual(refused(422, 'UNKNOWN_VEHICLE'))
    expect(await change({ note: 'x' })).toEqual(refused(400, 'INVALID_REQUEST'))
  })

  test('keeps an archived vehicle, category and project that it had', async () => {
    const vehicleId = await ada.addVehicle()
    const categoryId = await seedCategory(superDb, france.id)
    const projectId = randomUUID()
    await superDb.insert(project).values({ id: projectId, companyId: france.id, name: projectId })
    const id = await ada.addTrip(vehicleId, '2026-03-02', 100, { categoryId, projectId })
    await superDb.update(vehicle).set({ archivedAt: new Date() }).where(eq(vehicle.id, vehicleId))
    await superDb.update(project).set({ archivedAt: new Date() }).where(eq(project.id, projectId))
    const same = { version: 1, vehicleId, categoryId, projectId, metres: 200_000 }
    expect(await ada.send('PATCH', `/mileage/${id}`, same)).toMatchObject({ status: 200, body: { amount: 12_720 } })
    expect(await ada.send('PATCH', `/mileage/${id}`, { version: 2, categoryId: null })).toMatchObject({
      status: 200,
      body: { categoryId: null, projectId },
    })
  })

  test('moves it between drafts, and not out of a report that was submitted', async () => {
    const [one, two] = [await ada.newReport(), await ada.newReport()]
    const id = await ada.addTrip(car, '2026-03-02', 100, { reportId: one })
    const move = (version: number, reportId: string | null) =>
      ada.send('PATCH', `/mileage/${id}`, { version, reportId })
    expect(await move(1, two)).toMatchObject({ status: 200, body: { reportId: two } })
    expect(await move(2, null)).toMatchObject({ status: 200, body: { reportId: null } })
    expect(await move(3, one)).toMatchObject({ status: 200, body: { reportId: one } })
    await ada.submit(one)
    expect(await move(4, null)).toEqual(refused(409, 'REPORT_NOT_DRAFT'))
  })

  test('is for its owner, and for trips alone', async () => {
    const id = await ada.addTrip(car, '2026-03-02', 100)
    const purchase = await seedExpense(superDb, france.id, ada.id)
    expect(await ben.send('PATCH', `/mileage/${id}`, { version: 1 })).toEqual(refused(404, 'NOT_FOUND'))
    expect(await ada.send('PATCH', `/mileage/${purchase}`, { version: 1 })).toEqual(refused(404, 'NOT_FOUND'))
    await superDb.update(expense).set({ lockedAt: new Date(), withdrawnAt: new Date() }).where(eq(expense.id, id))
    expect(await ada.send('PATCH', `/mileage/${id}`, { version: 1 })).toEqual(refused(404, 'NOT_FOUND'))
  })

  test('at the same moment as another one leaves one of them', async () => {
    const id = await ada.addTrip(car, '2026-03-02', 100)
    const answers = await Promise.all(
      [200_000, 300_000].map((metres) => ada.send('PATCH', `/mileage/${id}`, { version: 1, metres })),
    )
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
  })
})

describe('the rates of a company', () => {
  /** Whoever may set a rate can set one from this day on. */
  const LATER = '2099-07-01'

  test('are written, replaced and deleted, each with its values in the history', async () => {
    const company = await companyIn(superDb, 'FR')
    const admin = await personIn(company, 'admin')
    const rate = { vehicleKind: 'car', fromDay: LATER, perKm: '0.50' }
    const put = (perKm: string) => admin.send('PUT', '/mileage/rates', { ...rate, perKm })
    const first = await put('0.50')
    const { id } = first.body
    expect(first).toEqual({ status: 200, body: { id, ...rate } })
    expect(await put('0.50')).toEqual(first)
    expect(await put('0.55')).toEqual({ status: 200, body: { id, ...rate, perKm: '0.55' } })
    expect(await admin.send('DELETE', `/mileage/rates/${id}`)).toEqual({ status: 204, body: null })
    expect(await admin.send('DELETE', `/mileage/rates/${id}`)).toEqual(refused(404, 'NOT_FOUND'))
    const changes = await superDb
      .select()
      .from(settingChange)
      .where(and(eq(settingChange.companyId, company.id), eq(settingChange.area, 'mileage-rate')))
      .orderBy(settingChange.at)
    expect(changes.map(({ targetId, before, after }) => [targetId, before, after])).toEqual([
      [id, null, rate],
      [id, rate, { ...rate, perKm: '0.55' }],
      [id, { ...rate, perKm: '0.55' }, null],
    ])
    expect(await countEvents(superDb, company.id, 'settings.changed')).toBe(3)
  })

  test.each([
    { role: 'employee', allowed: false },
    { role: 'manager', allowed: true },
    { role: 'accountant', allowed: true },
    { role: 'admin', allowed: true },
  ] as const)('are read and changed by a person whose role is $role: $allowed', async ({ role, allowed }) => {
    const company = await companyIn(superDb, 'FR')
    const [admin, person] = [await personIn(company, 'admin'), await personIn(company, role)]
    const rate = { vehicleKind: 'car', fromDay: LATER, perKm: '0.50' }
    const { id } = (await admin.send('PUT', '/mileage/rates', rate)).body
    const forbidden = refused(403, 'FORBIDDEN')
    const answers = [
      await person.send('GET', '/mileage/rates'),
      await person.send('PUT', '/mileage/rates', { ...rate, perKm: '0.55' }),
      await person.send('DELETE', `/mileage/rates/${id}`),
    ]
    if (allowed) expect(answers.map(({ status }) => status)).toEqual([200, 200, 204])
    else expect(answers).toEqual([forbidden, forbidden, forbidden])
    const { body } = await admin.send('GET', '/mileage/rates')
    expect(body.rates.map(({ perKm }: { perKm: string }) => perKm)).toEqual(allowed ? [] : ['0.50'])
  })

  test('are listed with who set each and when, beside those of the country', async () => {
    const company = await companyIn(superDb, 'FR')
    const [admin, manager] = [await personIn(company, 'admin'), await company.person('Max', ['manager'])]
    const max = driver(server, superDb, manager)
    const car = { vehicleKind: 'car', fromDay: LATER, perKm: '0.50' }
    const bicycle = { vehicleKind: 'bicycle', fromDay: '2026-01-01', perKm: '0.25' }
    for (const rate of [car, bicycle]) await admin.send('PUT', '/mileage/rates', rate)
    await max.send('PUT', '/mileage/rates', { ...car, perKm: '0.55' })
    // The same value again is no change.
    await admin.send('PUT', '/mileage/rates', { ...car, perKm: '0.55' })
    const changes = await superDb
      .select({ at: settingChange.at })
      .from(settingChange)
      .where(eq(settingChange.companyId, company.id))
      .orderBy(settingChange.at)
    const [, bicycleAt, carAt] = changes.map(({ at }) => at.toISOString())
    const { status, body } = await max.send('GET', '/mileage/rates')
    expect(status).toBe(200)
    expect(body.rates).toEqual([
      { id: expect.any(String), ...bicycle, setBy: { id: admin.id, name: 'Ada' }, setAt: bicycleAt },
      { id: expect.any(String), ...car, perKm: '0.55', setBy: { id: manager.id, name: 'Max' }, setAt: carAt },
    ])
    // The options of the country stay in the list, those for cars too, although the company has its own rate.
    expect(body.country).toMatchObject({ checked: false })
    expect(body.country.options).toHaveLength(9)
    expect(body.country.options[2]).toMatchObject({ id: 'car-5-cv', source: 'country', rule: { kind: 'scale' } })
  })

  test('are only an administrator’s to decide for a day that has passed', async () => {
    const company = await companyIn(superDb, 'FR')
    const admin = await personIn(company, 'admin')
    const others = [await personIn(company, 'manager'), await personIn(company, 'accountant', 'manager')]
    const today = todayIn('Europe/Paris', new Date())
    const yesterday = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10)
    const put = (person: typeof admin, fromDay: string, perKm: string | null) =>
      person.send('PUT', '/mileage/rates', { vehicleKind: 'car', fromDay, perKm })
    const { id } = (await put(admin, yesterday, '0.50')).body
    const passed = refused(422, 'RATE_IN_THE_PAST')
    for (const person of others) {
      expect(await put(person, yesterday, '5')).toEqual(passed)
      expect(await put(person, yesterday, null)).toEqual(passed)
      expect(await person.send('DELETE', `/mileage/rates/${id}`)).toEqual(passed)
      const own = await put(person, today, '0.60')
      expect(own.status).toBe(200)
      expect((await person.send('DELETE', `/mileage/rates/${own.body.id}`)).status).toBe(204)
    }
    const { body } = await admin.send('GET', '/mileage/rates')
    expect(body.rates).toMatchObject([{ id, fromDay: yesterday, perKm: '0.50' }])
    expect((await admin.send('DELETE', `/mileage/rates/${id}`)).status).toBe(204)
  })

  test('are not overwritten by someone who did not see the last decision', async () => {
    const company = await companyIn(superDb, 'FR')
    const [admin, manager] = [await personIn(company, 'admin'), await personIn(company, 'manager')]
    const rate = { vehicleKind: 'car', fromDay: LATER }
    const changed = refused(409, 'CHANGED_MEANWHILE')
    const put = async (person: typeof admin, perKm: string | null, expectedPerKm: string | null, fromDay = LATER) =>
      person.send('PUT', '/mileage/rates', { ...rate, fromDay, perKm, expectedPerKm })
    // Both pages show the official rate.
    const first = await put(admin, '0.50', null)
    expect(first.status).toBe(200)
    expect(await put(manager, '0.60', null)).toEqual(changed)
    // An answer that was lost is asked for again.
    expect(await put(admin, '0.50', null)).toEqual(first)
    // The rate of an earlier day counts on this one too.
    expect(await put(manager, '0.60', null, '2099-08-01')).toEqual(changed)
    expect(await put(manager, '0.60', '0.5', '2099-08-01')).toMatchObject({ status: 200 })

    expect(await put(manager, '0.55', '0.50')).toMatchObject({ status: 200 })
    const url = `/mileage/rates/${first.body.id}`
    expect(await admin.send('DELETE', `${url}?expectedPerKm=0.50`)).toEqual(changed)
    expect(await admin.send('DELETE', `${url}?expectedPerKm=official`)).toEqual(changed)
    expect(await admin.send('DELETE', `${url}?expectedPerKm=0.55`)).toMatchObject({ status: 204 })
  })

  test('end on the day from which the company goes back to the official one', async () => {
    const company = await companyIn(superDb, 'FR')
    const admin = await personIn(company, 'admin')
    const vehicleId = await admin.addVehicle()
    const put = (fromDay: string, perKm: string | null) =>
      admin.send('PUT', '/mileage/rates', { vehicleKind: 'car', fromDay, perKm })
    const paid = async (spentOn: string) =>
      (await admin.send('POST', '/mileage/estimate', { vehicleId, spentOn, metres: 100_000 })).body.amount
    const official = await paid('2026-03-02')
    await put('2026-01-01', '5')
    const back = await put('2026-03-01', null)
    expect(back).toMatchObject({ status: 200, body: { fromDay: '2026-03-01', perKm: null } })
    expect(await put('2026-03-01', null)).toEqual(back)
    expect([await paid('2026-02-28'), await paid('2026-03-02')]).toEqual([50_000, official])
    const { body } = await admin.send('GET', '/mileage/options?day=2026-03-02')
    expect(body.source).toBe('country')
    await admin.send('DELETE', `/mileage/rates/${back.body.id}`)
    expect(await paid('2026-03-02')).toBe(50_000)
    // Nothing is published for Greece, so there is nothing to go back to.
    const greek = await personIn(await companyIn(superDb, 'GR'), 'admin')
    const nothing = { vehicleKind: 'car', fromDay: LATER, perKm: null }
    expect(await greek.send('PUT', '/mileage/rates', nothing)).toEqual(refused(422, 'MILEAGE_RATE_MISSING'))
  })

  test('are listed with every decision, also about a rate that was replaced or removed', async () => {
    const company = await companyIn(superDb, 'FR')
    const [admin, manager] = [await personIn(company, 'admin'), await company.person('Max', ['manager'])]
    const max = driver(server, superDb, manager)
    const put = (person: Pick<typeof admin, 'send'>, fromDay: string, perKm: string | null) =>
      person.send('PUT', '/mileage/rates', { vehicleKind: 'car', fromDay, perKm })
    await put(admin, '2026-01-01', '0.40')
    await put(max, LATER, '10.00')
    const { id } = (await put(max, LATER, '0.90')).body
    await admin.send('PUT', '/mileage/rates', { vehicleKind: 'bicycle', fromDay: '2026-01-01', perKm: '0.25' })
    await put(max, '2099-08-01', null)
    await admin.send('DELETE', `/mileage/rates/${id}`)
    const { body } = await max.send('GET', '/mileage/rates')
    const [ada, him] = [
      { id: admin.id, name: 'Ada' },
      { id: manager.id, name: 'Max' },
    ]
    const car = { vehicleKind: 'car', id: expect.any(String), at: expect.stringMatching(/^2\d{3}-.*Z$/) }
    expect(body.changes).toEqual([
      // Without it, the older rate of the company counts again.
      { ...car, fromDay: LATER, before: '0.90', after: '0.40', by: ada },
      { ...car, fromDay: '2099-08-01', before: '0.90', after: null, by: him },
      { ...car, vehicleKind: 'bicycle', fromDay: '2026-01-01', before: null, after: '0.25', by: ada },
      { ...car, fromDay: LATER, before: '10.00', after: '0.90', by: him },
      { ...car, fromDay: LATER, before: '0.40', after: '10.00', by: him },
      { ...car, fromDay: '2026-01-01', before: null, after: '0.40', by: ada },
    ])
  })

  test('tell the others who may change them, with the values before and after', async () => {
    const company = await companyIn(superDb, 'FR')
    const [admin, manager, accountant] = [
      await personIn(company, 'admin'),
      await personIn(company, 'manager'),
      await personIn(company, 'employee', 'accountant'),
    ]
    await personIn(company, 'employee')
    const gone = await personIn(company, 'admin')
    await superDb.update(membership).set({ removedAt: new Date() }).where(eq(membership.userId, gone.id))
    const told = async () => {
      const rows = await superDb.delete(notice).where(eq(notice.companyId, company.id)).returning()
      const [first] = rows
      for (const row of rows) expect([row.kind, row.data]).toEqual(['mileage-rate-changed', first?.data])
      return { to: rows.map(({ userId }) => userId).sort(), data: first?.data }
    }

    const rate = { vehicleKind: 'car', fromDay: LATER }
    const { id } = (await admin.send('PUT', '/mileage/rates', { ...rate, perKm: '0.50' })).body
    const about = { rateId: id, ...rate }
    expect(await told()).toEqual({ to: [manager.id, accountant.id].sort(), data: { ...about, after: '0.50' } })
    await manager.send('PUT', '/mileage/rates', { ...rate, perKm: '0.55' })
    expect(await told()).toEqual({
      to: [admin.id, accountant.id].sort(),
      data: { ...about, before: '0.50', after: '0.55' },
    })
    await manager.send('PUT', '/mileage/rates', { ...rate, perKm: '0.55' })
    expect(await told()).toEqual({ to: [], data: undefined })
    await accountant.send('DELETE', `/mileage/rates/${id}`)
    expect(await told()).toEqual({ to: [admin.id, manager.id].sort(), data: { ...about, before: '0.55' } })
  })

  test.each(['0', '0.00', '-1', '1,5', '1e3', '12345', '0.12345', ''])('are not "%s"', async (perKm) => {
    const admin = await personIn(france, 'admin')
    const rate = { vehicleKind: 'car', fromDay: LATER, perKm }
    expect(await admin.send('PUT', '/mileage/rates', rate)).toEqual(refused(400, 'INVALID_REQUEST'))
  })

  // The guard reads the roles before the transaction of the change starts.
  test('are not changed by someone who lost the right since the guard let them in', async () => {
    const company = await companyIn(superDb, 'FR')
    const [admin] = [await personIn(company, 'admin'), await personIn(company, 'admin')]
    const rate = { vehicleKind: 'car' as const, fromDay: LATER, perKm: '0.50' }
    const { id } = (await admin.send('PUT', '/mileage/rates', rate)).body
    const member = { userId: admin.id, companyId: company.id, memberId: id, roles: ['admin' as const], sessionId: id }
    await superDb
      .update(membership)
      .set({ roles: ['employee'] })
      .where(eq(membership.userId, admin.id))
    const forbidden = { statusCode: 403, code: 'FORBIDDEN' }
    await expect(changeRate(server.deps, member, { ...rate, perKm: '9' })).rejects.toMatchObject(forbidden)
    await expect(deleteRate(server.deps, member, id)).rejects.toMatchObject(forbidden)
  })
})

test("the year's table names each person and vehicle, for whoever reviews", async () => {
  const company = await companyIn(superDb, 'FR')
  const [eve, paula] = [await personIn(company), await personIn(company, 'accountant')]
  const vehicleId = await eve.addVehicle()
  await eve.drive([vehicleId, '2026-03-02', 6_000])
  await eve.addTrip(vehicleId, '2026-03-03', 10) // A draft is not there.
  expect(await paula.send('GET', '/mileage/years/2026')).toEqual({
    status: 200,
    body: {
      year: 2026,
      currency: 'EUR',
      vehicles: [
        {
          userId: eve.id,
          person: 'Ada',
          vehicleId,
          name: 'My car',
          registration: 'AB-123-CD',
          kind: 'car',
          metres: 6_000_000,
          paid: 353_700,
          scale: 353_700,
          difference: 0,
        },
      ],
    },
  })
  expect((await paula.send('GET', '/mileage/years/2025')).body.vehicles).toEqual([])
  expect(await eve.send('GET', '/mileage/years/2026')).toEqual(refused(403, 'FORBIDDEN'))
})
