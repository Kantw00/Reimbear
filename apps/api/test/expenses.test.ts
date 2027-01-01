import { randomUUID } from 'node:crypto'
import { NO_FACTS } from '@reimbear/core'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { reading } from '../src/db/accounting-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { category, expense, expenseLine, fileRemoval, project, receipt, ruleFinding } from '../src/db/expense-schema.ts'
import { seedCategory, seedReport } from './support/expenses.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { buyersIn, kindsOf, seedRates, seedReceipt, seedReversal } from './support/purchases.ts'
import { countEvents } from './support/rows.ts'
import { startTestServer } from './support/server.ts'

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let swiss: Awaited<ReturnType<typeof buyersIn>>
let ada: typeof swiss.first
let ben: typeof swiss.first

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database)
  await seedRates(superDb, 'ecb', '2026-12-23', { CHF: '0.93' })
  await seedRates(superDb, 'ecb', '2026-12-24', { CHF: '0.9249', HUF: '400' })
  swiss = await buyersIn(server, superDb, 'CH', ['Ada', 'Ben'])
  ada = swiss.first
  ben = swiss.second
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

beforeEach(() => {
  // Only the date: the timers of the database driver and of the server keep running.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-26T12:00:00Z') })
})
afterEach(() => void vi.useRealTimers())

const refused = (status: number, code: string) => ({ status, body: { code } })
const lunch = { country: 'CH', currency: 'CHF', amount: 4650, lines: [{ vatRate: 810, gross: 4650 }] }
/** What is said of every purchase whose receipt was not read, as those here. `kindsOf` leaves it out. */
const dinner = { country: 'DE', currency: 'EUR', amount: 10_000 }

describe('a purchase', () => {
  test('at home has its VAT calculated: CHF 46.50 at 8.1% holds 3.48', async () => {
    const id = randomUUID()
    const receiptId = await seedReceipt(superDb, swiss.id, ada.id)
    const merchant = 'Café du Port'
    const body = { id, receiptId, merchant, note: 'Two\nlines', attendees: ['Zoë', 'Ben'], tip: 200, ...lunch }
    const stored = {
      id,
      version: 1,
      kind: 'purchase',
      reportId: null,
      spentOn: '2026-12-24',
      datePrinted: null,
      merchant,
      merchantLatin: null,
      note: 'Two\nlines',
      categoryId: swiss.categoryId,
      projectId: null,
      country: 'CH',
      currency: 'CHF',
      currencyDigits: 2,
      amount: 4650,
      tip: 200,
      companyAmount: 4650,
      rate: '1',
      rateSource: 'same',
      rateDay: null,
      receiptId,
      confirmedFields: [],
      attendees: ['Zoë', 'Ben'],
      lines: [{ vatRate: 810, gross: 4650, vat: 348 }],
      taxes: [],
      trip: null,
      wasSent: false,
      missing: [],
      // Without a policy, nothing is asked for it and nothing is said.
      ...NO_FACTS,
      ...{ policy: null, ask: null },
      findings: [],
    }
    expect(await ada.buy(body)).toEqual({ status: 201, body: stored })
    expect(await ada.read(id)).toEqual({ status: 200, body: stored })
    // Sent again, whatever else it says now: the draft answers what is stored.
    expect(await ada.buy({ ...body, amount: 1, lines: [] })).toEqual({ status: 200, body: stored })
  })

  test('with the same id twice at once makes one expense, and nobody else gets the id', async () => {
    const id = randomUUID()
    const answers = await Promise.all([ada.buy({ id, ...lunch }), ada.buy({ id, ...lunch })])
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 201])
    expect(await superDb.$count(expense, eq(expense.id, id))).toBe(1)
    expect(await ben.buy({ id, ...lunch })).toEqual(refused(409, 'ID_ALREADY_USED'))
    // Another company is another world.
    const other = await buyersIn(server, superDb, 'CH')
    expect(await other.first.buy({ id, ...lunch })).toMatchObject({ status: 201 })
  })

  test('can lack any part, and says what is missing', async () => {
    const id = randomUUID()
    expect(await ada.send('POST', '/expenses', { id })).toMatchObject({
      status: 201,
      body: {
        amount: null,
        companyAmount: null,
        missing: ['spentOn', 'merchant', 'categoryId', 'country', 'currency', 'amount'],
        findings: [],
      },
    })
    const parts = { spentOn: '2026-12-24', merchant: 'Kiosk', categoryId: swiss.categoryId, country: 'CH' }
    expect((await ada.change(id, { version: 1, ...parts, currency: 'CHF', amount: 500 })).body.missing).toEqual([
      'lines',
    ])
    expect((await ada.change(id, { version: 2, lines: [{ vatRate: 260, gross: 500 }] })).body).toMatchObject({
      version: 3,
      lines: [{ vatRate: 260, gross: 500, vat: 13 }],
      missing: [],
    })
  })

  test('needs its attendees where the category asks for them', async () => {
    const categoryId = await seedCategory(superDb, swiss.id, { needsAttendees: true })
    const { body } = await ada.buy({ ...lunch, categoryId })
    expect(body.missing).toEqual(['attendees'])
    expect((await ada.change(body.id, { version: 1, attendees: ['Zoë'] })).body.missing).toEqual([])
  })

  test('has lines that add up to its amount', async () => {
    const lines = [
      { vatRate: 810, gross: 3000 },
      { vatRate: 260, gross: 1600 },
    ]
    const wrong = refused(422, 'LINES_DO_NOT_ADD_UP')
    expect(await ada.buy({ ...lunch, lines })).toEqual(wrong)
    const { body } = await ada.buy({ ...lunch, amount: 4600, lines })
    expect(body.lines).toEqual([
      { vatRate: 810, gross: 3000, vat: 225 },
      { vatRate: 260, gross: 1600, vat: 41 },
    ])
    expect(await ada.change(body.id, { version: 1, amount: 4700 })).toEqual(wrong)
    expect(await ada.change(body.id, { version: 1, lines: [{ vatRate: 810, gross: 4601 }] })).toEqual(wrong)
  })

  test('keeps the VAT that is printed, and flags one that does not fit its rate', async () => {
    const printed = (vat: number) => ada.buy({ ...lunch, lines: [{ vatRate: 810, gross: 4650, vat }] })
    // Up to five units are explained by the rounding of each article.
    const [near, far] = [await printed(350), await printed(400)]
    expect([near.body.lines[0].vat, kindsOf(near)]).toEqual([350, []])
    expect([far.body.lines[0].vat, kindsOf(far)]).toEqual([400, ['vat-differs']])
    expect(await printed(4651)).toEqual(refused(400, 'INVALID_REQUEST'))
  })

  test('takes the VAT of an amount with a tip as right with the tip or without it', async () => {
    // 53.00 × 8.1 / 108.1 = 3.9713, and 58.00 × 8.1 / 108.1 = 4.3460.
    const paid = async (vat: number, tip: number | null = 500) =>
      kindsOf(await ada.buy({ ...lunch, amount: 5800, tip, lines: [{ vatRate: 810, gross: 5800, vat }] }))
    expect([await paid(397), await paid(435), await paid(300), await paid(397, null)]).toEqual([
      [],
      [],
      ['vat-differs'],
      ['vat-differs'],
    ])
    // One line holds the tip, not each of them.
    const lines = [
      { vatRate: 810, gross: 2900, vat: 180 },
      { vatRate: 260, gross: 2900, vat: 61 },
    ]
    expect(kindsOf(await ada.buy({ ...lunch, amount: 5800, tip: 500, lines }))).toEqual(['vat-differs'])
  })

  test.each([
    { companyAmount: 1 },
    { readingId: randomUUID() },
    { rate: '1' },
    { ownerId: randomUUID() },
    { lines: [{ vatRate: 810, gross: 4650, account: '5820' }] },
    { amount: 0 },
    { amount: -1 },
    { amount: 10.5 },
    { amount: 10_000_000_000_001 },
    { currency: null },
    { tip: 4651 },
    { spentOn: '2026-02-30' },
    { spentOn: '0000-01-01' },
    { merchant: 'a\nb' },
    { merchantLatin: '\u202Eevil' },
    { note: 'a\u0000b' },
    { attendees: ['x'.repeat(101)] },
    { attendees: Array.from({ length: 51 }, () => 'Zoë') },
    { confirmedFields: ['companyAmount'] },
    { typedRate: '0' },
    { typedRate: '1,5' },
    { typedRate: '1.1', chargedAmount: 100 },
    // There is no rate between a currency and itself.
    { typedRate: '1.1' },
    { chargedAmount: 4650 },
  ])('is refused with %j', async (input) => {
    expect(await ada.buy({ ...lunch, ...input })).toEqual(refused(400, 'INVALID_REQUEST'))
  })

  test('names only what exists, and what its owner may use', async () => {
    const other = await buyersIn(server, superDb, 'CH')
    const archived = await seedCategory(superDb, swiss.id, { archivedAt: new Date() })
    const { id: sent } = await seedReport(superDb, swiss.id, ada.id, { state: 'submitted', expenses: [{}] })
    const cases: [object, number, string][] = [
      [{ country: 'XX' }, 422, 'UNKNOWN_COUNTRY'],
      [{ country: 'EU' }, 422, 'UNKNOWN_COUNTRY'],
      [{ currency: 'XXX' }, 422, 'UNKNOWN_CURRENCY'],
      // At noon UTC the 27th has begun in New Zealand, and the 28th nowhere.
      [{ spentOn: '2026-12-28' }, 422, 'DATE_IN_FUTURE'],
      [{ categoryId: other.categoryId }, 422, 'UNKNOWN_CATEGORY'],
      [{ categoryId: archived }, 422, 'UNKNOWN_CATEGORY'],
      [{ projectId: randomUUID() }, 422, 'UNKNOWN_PROJECT'],
      [{ receiptId: await seedReceipt(superDb, swiss.id, ben.id) }, 422, 'UNKNOWN_RECEIPT'],
      [{ receiptId: await seedReceipt(superDb, other.id, other.first.id) }, 422, 'UNKNOWN_RECEIPT'],
      [{ reportId: await ben.newReport() }, 422, 'UNKNOWN_REPORT'],
      [{ reportId: await other.first.newReport() }, 422, 'UNKNOWN_REPORT'],
      [{ reportId: sent }, 409, 'REPORT_NOT_DRAFT'],
    ]
    const { body } = await ada.buy(lunch)
    for (const [input, status, code] of cases) {
      expect(await ada.buy({ ...lunch, ...input }), code).toEqual(refused(status, code))
      expect(await ada.change(body.id, { version: 1, ...input }), code).toEqual(refused(status, code))
    }
    expect((await ada.read(body.id)).body).toEqual(body)
  })

  test('is no day that has begun nowhere, and can be one that has not begun where the company is', async () => {
    vi.setSystemTime(new Date('2026-12-26T09:59:00Z')) // One minute before midnight on the Line Islands.
    expect(await ada.buy({ ...lunch, spentOn: '2026-12-27' })).toEqual(refused(422, 'DATE_IN_FUTURE'))
    vi.setSystemTime(new Date('2026-12-26T10:00:00Z'))
    expect(await ada.buy({ ...lunch, spentOn: '2026-12-27' })).toMatchObject({ status: 201 })
    vi.setSystemTime(new Date('2026-12-26T23:30:00Z')) // Past midnight in Zurich.
    expect(await ada.buy({ ...lunch, spentOn: '2026-12-27' })).toMatchObject({ status: 201 })
    expect(await ada.buy({ ...lunch, spentOn: '2026-12-28' })).toEqual(refused(422, 'DATE_IN_FUTURE'))
  })
})

describe('the amount in the currency of the company', () => {
  test('comes from the official rate: EUR 100 on 24 December 2026 are CHF 92.49', async () => {
    expect((await ada.buy(dinner)).body).toMatchObject({
      companyAmount: 9249,
      rate: '0.9249',
      rateSource: 'ecb',
      rateDay: '2026-12-24',
      lines: [{ vatRate: 0, gross: 10_000, vat: 0 }],
      missing: [],
      findings: [],
    })
  })

  test('is what the card was charged when the person knows it, flagged beyond 5%', async () => {
    const near = await ada.buy({ ...dinner, chargedAmount: 9310 })
    const card = { rate: null, rateSource: 'card', rateDay: null }
    expect(near.body).toMatchObject({ companyAmount: 9310, ...card, findings: [] })
    // 5% of 92.49 are 4.62: up to 97.11.
    const far = await ada.buy({ ...dinner, chargedAmount: 9800 })
    expect(far.body).toMatchObject({ companyAmount: 9800, ...card })
    expect(kindsOf(far)).toEqual(['charged-far-from-rate'])
    // With the rate that it was compared with, and who published it.
    const official = { rate: '0.9249', day: '2026-12-24', source: 'ecb' }
    expect(far.body.findings[0]?.detail).toEqual({ fields: [], official })
    const back = await ada.change(far.body.id, { version: 1, chargedAmount: null })
    expect(back.body).toMatchObject({ companyAmount: 9249, rateSource: 'ecb', findings: [] })
  })

  test('is looked up again when the day, the amount or the currency change', async () => {
    const { id } = (await ada.buy({ ...dinner, chargedAmount: 9310 })).body
    // What was charged stays while nothing that it was charged for changes.
    expect((await ada.change(id, { version: 1, note: 'x', ...dinner })).body).toMatchObject({ companyAmount: 9310 })
    expect((await ada.change(id, { version: 2, amount: 20_000 })).body).toMatchObject({
      companyAmount: 18_498,
      rateSource: 'ecb',
      lines: [{ vatRate: 0, gross: 20_000, vat: 0 }],
      dropped: { lines: [], taxes: [], chargedAmount: 9310, typedRate: null },
    })
    expect((await ada.change(id, { version: 3, spentOn: '2026-12-23' })).body).toMatchObject({
      companyAmount: 18_600,
      rateDay: '2026-12-23',
    })
    expect((await ada.change(id, { version: 4, currency: 'CHF' })).body).toMatchObject({
      companyAmount: 20_000,
      rate: '1',
      rateSource: 'same',
      rateDay: null,
    })
  })

  test('keeps what was charged when the amount is typed after it', async () => {
    const { amount, ...before } = dinner
    const { id } = (await ada.buy({ ...before, chargedAmount: 9310 })).body
    expect((await ada.change(id, { version: 1, amount })).body).toMatchObject({
      companyAmount: 9310,
      rateSource: 'card',
      missing: [],
    })
  })

  test('keeps what the person said of the rate when only the day changes, and compares it with the new day', async () => {
    const card = { companyAmount: 9750, rate: null, rateSource: 'card', dropped: null }
    const charged = await ada.buy({ ...dinner, chargedAmount: 9750 })
    // 5% above the rate of the 24th are 97.11, and above that of the 23rd 97.65.
    expect(kindsOf(charged)).toEqual(['charged-far-from-rate'])
    const { id } = charged.body
    const dayBefore = await ada.change(id, { version: 1, spentOn: '2026-12-23' })
    expect(dayBefore.body).toMatchObject({ ...card, findings: [] })
    expect((await ada.change(id, { version: 2, spentOn: null })).body).toMatchObject({ ...card, missing: ['spentOn'] })
    const again = await ada.change(id, { version: 3, spentOn: '2026-12-24' })
    expect(again.body).toMatchObject({ ...card, missing: [] })
    expect(kindsOf(again)).toEqual(['charged-far-from-rate'])

    const won = { country: 'KP', currency: 'KPW', amount: 90_000 }
    const typed = await ada.buy({ ...won, typedRate: '0.001' })
    expect((await ada.change(typed.body.id, { version: 1, spentOn: '2026-12-23' })).body).toMatchObject({
      companyAmount: 90,
      rate: '0.001',
      rateSource: 'typed',
      missing: [],
      dropped: null,
    })
  })

  test('loses only what null names: the amount charged or the typed rate', async () => {
    const typed = { companyAmount: 9400, rate: '0.94', rateSource: 'typed', dropped: null }
    const card = { companyAmount: 9310, rate: null, rateSource: 'card', dropped: null }
    const official = { companyAmount: 9249, rate: '0.9249', rateSource: 'ecb', dropped: null }

    const withRate = (await ada.buy({ ...dinner, typedRate: '0.94' })).body.id
    expect((await ada.change(withRate, { version: 1, chargedAmount: null })).body).toMatchObject(typed)
    expect((await ada.change(withRate, { version: 2, typedRate: null })).body).toMatchObject(official)

    const withCharge = (await ada.buy({ ...dinner, chargedAmount: 9310 })).body.id
    expect((await ada.change(withCharge, { version: 1, typedRate: null })).body).toMatchObject(card)
    expect((await ada.change(withCharge, { version: 2, typedRate: '0.94', chargedAmount: null })).body).toMatchObject(
      typed,
    )
    expect((await ada.change(withCharge, { version: 3, typedRate: null, chargedAmount: null })).body).toMatchObject(
      official,
    )
  })

  test('says which typed rate or amount charged went with the amount or the currency', async () => {
    const typed = (await ada.buy({ ...dinner, typedRate: '0.94' })).body.id
    // Null names the other one, so the rate still goes because of the amount.
    expect((await ada.change(typed, { version: 1, amount: 20_000, chargedAmount: null })).body).toMatchObject({
      companyAmount: 18_498,
      rateSource: 'ecb',
      dropped: { lines: [], taxes: [], chargedAmount: null, typedRate: '0.94' },
    })
    const removed = (await ada.buy({ ...dinner, typedRate: '0.94' })).body.id
    expect((await ada.change(removed, { version: 1, amount: 20_000, typedRate: null })).body.dropped).toBeNull()
    const replaced = (await ada.buy({ ...dinner, chargedAmount: 9310 })).body.id
    expect((await ada.change(replaced, { version: 1, amount: 20_000, chargedAmount: 18_600 })).body).toMatchObject({
      companyAmount: 18_600,
      rateSource: 'card',
      dropped: null,
    })
    const dropped = { lines: [], taxes: [], chargedAmount: 9310, typedRate: null }
    const abroad = (await ada.buy({ ...dinner, chargedAmount: 9310 })).body.id
    expect((await ada.change(abroad, { version: 1, currency: 'CHF' })).body).toMatchObject({
      companyAmount: 10_000,
      rateSource: 'same',
      dropped,
    })
    // The currency was not known yet when the amount charged was typed.
    const unknown = (await ada.buy({ country: 'DE', chargedAmount: 9310 })).body.id
    expect((await ada.change(unknown, { version: 1, currency: 'CHF', amount: 10_000 })).body).toMatchObject({
      rateSource: 'same',
      dropped,
    })
  })

  test('is missing when it rounds to nothing', async () => {
    const forint = { country: 'HU', currency: 'HUF' }
    const { body } = await ada.buy({ ...forint, amount: 1 })
    expect(body).toMatchObject({ companyAmount: null, rate: '0.00231225', missing: ['companyAmount'] })
    expect((await ada.change(body.id, { version: 1, chargedAmount: 1 })).body).toMatchObject({
      companyAmount: 1,
      missing: [],
    })
  })

  test('is not larger than what can be stored', async () => {
    const huge = { ...dinner, amount: 10_000_000_000_000 }
    for (const typedRate of ['2', '9999999999']) {
      expect(await ada.buy({ ...huge, typedRate })).toEqual(refused(400, 'INVALID_REQUEST'))
    }
  })

  test('is judged by the category in the currency of the company: a limit of CHF 20 and forints', async () => {
    const admin = await swiss.buyer('Eve', ['admin'])
    const categoryId = await seedCategory(superDb, swiss.id)
    const limit = { id: randomUUID(), kind: 'limit', categoryId, amount: 2000, level: 'block' }
    expect(await admin.send('POST', '/rules', limit)).toMatchObject({ status: 201 })
    // HUF 400 are a euro, and CHF 0.9249.
    const spend = (amount: number) => ada.buy({ country: 'HU', currency: 'HUF', amount, categoryId })
    const [under, over] = [await spend(860_000), await spend(870_000)]
    expect(under.body).toMatchObject({ companyAmount: 1989, findings: [] })
    expect(over.body).toMatchObject({
      companyAmount: 2012,
      findings: [{ kind: 'limit', level: 'block', otherExpenseId: null, explanation: null }],
    })
    await superDb.update(category).set({ archivedAt: new Date() }).where(eq(category.id, categoryId))
  })
})

test('a wrong currency and one without an official rate are flagged', async () => {
  const { first: eve } = await buyersIn(server, superDb, 'IE')
  await seedRates(superDb, 'ec-monthly', '2026-12-01', { EGP: '55.9', CHF: '0.93' })
  const cairo = { country: 'EG', currency: 'EGP', amount: 10_000 }
  expect((await eve.buy(cairo)).body).toMatchObject({ companyAmount: 179, rateSource: 'ec-monthly' })
  const far = await eve.buy({ ...cairo, chargedAmount: 10_000 })
  expect(kindsOf(far)).toEqual(['charged-far-from-rate'])
  expect(far.body.findings[0]?.detail).toMatchObject({ official: { day: '2026-12-01', source: 'ec-monthly' } })
  expect(kindsOf(await eve.buy({ ...cairo, amount: 9_000, typedRate: '1' }))).toEqual(['charged-far-from-rate'])
  expect(kindsOf(await eve.buy({ ...cairo, amount: 8_000, typedRate: '0.018' }))).toEqual([])

  const pyongyang = { country: 'KP', currency: 'KPW', amount: 90_000 }
  const unknown = await eve.buy(pyongyang)
  expect(unknown.body).toMatchObject({
    companyAmount: null,
    rate: null,
    missing: ['companyAmount'],
    findings: [],
  })
  const typed = await eve.change(unknown.body.id, { version: 1, typedRate: '0.001' })
  expect(typed.body).toMatchObject({ companyAmount: 90, rate: '0.001', rateSource: 'typed', missing: [] })
  expect(kindsOf(typed)).toEqual(['rate-not-verified'])
  const charged = await eve.change(unknown.body.id, { version: 2, chargedAmount: 95 })
  expect(charged.body).toMatchObject({ companyAmount: 95, rate: null, rateSource: 'card' })
  expect(kindsOf(charged)).toEqual(['rate-not-verified'])
})

describe('a currency with other decimals', () => {
  const invalid = refused(400, 'INVALID_REQUEST')
  const taxes = [{ label: 'MwSt', rate: null, amount: 100 }]

  test.each([
    { currency: 'JPY', sent: { amount: 100, tip: 5, taxes: [{ label: 'MwSt', rate: null, amount: 1 }] } },
    { currency: 'KWD', sent: { amount: 100_000, tip: 5_000, taxes: [{ label: 'MwSt', rate: null, amount: 1_000 }] } },
  ])('needs every amount again: EUR to $currency', async ({ currency, sent }) => {
    const before = { ...dinner, tip: 500, taxes }
    const { id } = (await ada.buy(before)).body
    expect(await ada.change(id, { version: 1, currency })).toEqual(invalid)
    for (const part of ['amount', 'tip', 'taxes'] as const) {
      const { [part]: _, ...others } = sent
      expect(await ada.change(id, { version: 1, currency, ...others })).toEqual(invalid)
    }
    // Without a currency for a moment, the numbers would lose their decimals too.
    expect(await ada.change(id, { version: 1, currency: null, amount: null })).toEqual(invalid)
    expect((await ada.read(id)).body).toMatchObject({ ...before, version: 1 })
    expect(await ada.change(id, { version: 1, currency, ...sent })).toMatchObject({
      status: 200,
      body: { currency, ...sent, lines: [{ vatRate: 0, gross: sent.amount, vat: 0 }] },
    })
  })

  test('needs the VAT lines again at home, and not those that go with the country', async () => {
    const { id } = (await ada.buy(lunch)).body
    expect(await ada.change(id, { version: 1, currency: 'JPY', amount: 4650 })).toEqual(invalid)
    const lines = [{ vatRate: 810, gross: 47 }]
    expect((await ada.change(id, { version: 1, currency: 'JPY', amount: 47, lines })).body).toMatchObject({ lines })
    const kyoto = { country: 'JP', currency: 'JPY', amount: 3280 }
    const other = (await ada.buy(lunch)).body.id
    expect((await ada.change(other, { version: 1, ...kyoto })).body).toMatchObject({
      ...kyoto,
      lines: [{ vatRate: 0, gross: 3280, vat: 0 }],
      dropped: { lines: [{ vatRate: 810, gross: 4650, vat: 348 }] },
    })
  })

  test('is not asked for where the decimals are the same or no amount is stored', async () => {
    const { id } = (await ada.buy({ ...dinner, tip: 500, taxes })).body
    expect((await ada.change(id, { version: 1, currency: 'USD' })).body).toMatchObject({ amount: 10_000, tip: 500 })
    const empty = (await ada.buy({ country: 'DE', currency: 'EUR' })).body.id
    expect(await ada.change(empty, { version: 1, currency: 'JPY' })).toMatchObject({ status: 200 })
  })
})

describe('a purchase in another country', () => {
  test.each([
    {
      where: 'New York',
      input: {
        country: 'US',
        currency: 'USD',
        amount: 13_000,
        tip: 2_000,
        taxes: [
          { label: 'NY State Tax', rate: 400, amount: 400 },
          { label: 'NYC Tax', rate: 450, amount: 450 },
        ],
      },
    },
    {
      where: 'Vancouver',
      input: {
        country: 'CA',
        currency: 'CAD',
        amount: 11_200,
        taxes: [
          { label: 'GST', rate: 500, amount: 500 },
          { label: 'PST', rate: null, amount: 700 },
        ],
      },
    },
    {
      where: 'Kyoto',
      input: {
        country: 'JP',
        currency: 'JPY',
        amount: 3280,
        merchant: '株式会社さくら',
        merchantLatin: 'Sakura',
        taxes: [
          { label: '消費税 8%', rate: 800, amount: 80 },
          { label: '消費税 10%', rate: 1000, amount: 200 },
        ],
      },
    },
    {
      where: 'Milan',
      input: {
        country: 'IT',
        currency: 'EUR',
        amount: 12_200,
        taxes: [{ label: 'IVA', rate: 2200, amount: 2200 }],
      },
    },
  ])('in $where keeps its taxes as printed, and costs one line at 0%', async ({ input }) => {
    const { first: eve } = await buyersIn(server, superDb, 'DE')
    const { status, body } = await eve.buy({ ...input, chargedAmount: input.currency === 'EUR' ? null : 10_000 })
    expect(status).toBe(201)
    expect(body).toMatchObject({ ...input, lines: [{ vatRate: 0, gross: input.amount, vat: 0 }], missing: [] })
    const rows = await superDb.select().from(expenseLine).where(eq(expenseLine.expenseId, body.id))
    expect(rows.map(({ vat, vatAccount }) => [vat, vatAccount])).toEqual([[0, null]])
  })

  test('has no VAT line, and at home there is no tax', async () => {
    const taxes = [{ label: 'MwSt', rate: 1900, amount: 1597 }]
    const wrong = refused(422, 'TAXES_IN_WRONG_PLACE')
    expect(await ada.buy({ ...dinner, lines: [{ vatRate: 1900, gross: 10_000 }] })).toEqual(wrong)
    expect(await ada.buy({ ...lunch, lines: [], taxes })).toEqual(wrong)
    const { country: _, ...nowhere } = lunch
    expect(await ada.buy({ ...nowhere, taxes })).toEqual(wrong)
    expect(await ada.buy({ ...dinner, taxes: [{ label: 'MwSt', rate: 1900, amount: 10_001 }] })).toEqual(
      refused(422, 'TAXES_TOO_HIGH'),
    )
    const { body } = await ada.buy({ ...dinner, taxes })
    expect(await ada.change(body.id, { version: 1, amount: 1_000 })).toEqual(refused(422, 'TAXES_TOO_HIGH'))
  })

  test('turns lines into taxes when the country changes, and says what was dropped', async () => {
    const { id } = (await ada.buy(lunch)).body
    const abroad = await ada.change(id, { version: 1, country: 'DE' })
    expect(abroad.body).toMatchObject({
      lines: [{ vatRate: 0, gross: 4650, vat: 0 }],
      taxes: [],
      dropped: { lines: [{ vatRate: 810, gross: 4650, vat: 348 }], taxes: [] },
      missing: [],
    })
    const taxes = [{ label: 'MwSt', rate: 1900, amount: 742 }]
    expect((await ada.change(id, { version: 2, taxes })).body).toMatchObject({ taxes, dropped: null })
    expect((await ada.change(id, { version: 3, country: 'CH' })).body).toMatchObject({
      lines: [],
      taxes: [],
      dropped: { lines: [], taxes },
      missing: ['lines'],
    })
    expect((await ada.change(id, { version: 4, lines: lunch.lines })).body).toMatchObject({
      dropped: null,
      missing: [],
    })
  })
})

describe('the VAT rates at home', () => {
  const at24 = { country: 'EE', currency: 'EUR', amount: 1240, lines: [{ vatRate: 2400, gross: 1240 }] }

  test('of a day: 24% is unusual in Estonia on 30 June 2025, and not on 1 July', async () => {
    const { first: eve } = await buyersIn(server, superDb, 'EE')
    // Months ago, so that the rule on the delay speaks as well.
    const on = async (spentOn: string) => kindsOf(await eve.buy({ ...at24, spentOn }))
    expect(await on('2025-06-30')).toEqual(['max-delay', 'unusual-rate'])
    expect(await on('2025-07-01')).toEqual(['max-delay'])
  })

  test('can be the own rate of the company', async () => {
    const estonia = await buyersIn(server, superDb, 'EE')
    const accountant = await estonia.buyer('Paula', ['employee', 'accountant'])
    const own = { id: randomUUID(), rate: 2400, label: 'Early', from: '2025-06-01', until: '2025-06-30' }
    expect(await accountant.send('POST', '/vat-rates', own)).toMatchObject({ status: 201 })
    expect(kindsOf(await estonia.first.buy({ ...at24, spentOn: '2025-06-30' }))).toEqual(['max-delay'])
  })

  test('are not known in 2020, and any is accepted', async () => {
    expect(kindsOf(await ada.buy({ ...lunch, spentOn: '2020-03-02' }))).toEqual(['max-delay', 'rates-unknown'])
  })

  test('in France need the name of the company above EUR 150 before VAT', async () => {
    const { first: eve } = await buyersIn(server, superDb, 'FR')
    const spend = (gross: number, input: object = {}) =>
      eve.buy({ country: 'FR', currency: 'EUR', amount: gross, lines: [{ vatRate: 2000, gross }], ...input })
    expect(kindsOf(await spend(18_000))).toEqual([]) // 150.00 and 30.00 of VAT
    expect(kindsOf(await spend(18_002))).toEqual(['invoice-needs-company-name'])
    expect(kindsOf(await eve.buy({ country: 'IT', currency: 'EUR', amount: 50_000 }))).toEqual([])
  })
})

describe('a duplicate', () => {
  const duplicate = { kind: 'duplicate', level: 'warn', explanation: null }

  test('names the other expense of the same person', async () => {
    const buy = { ...lunch, merchant: 'Café du Port', amount: 1111, lines: [{ vatRate: 810, gross: 1111 }] }
    const first = await ada.buy(buy)
    const second = await ada.buy({ ...buy, merchant: 'CAFE DU PORT' })
    expect(second.body.findings).toEqual([{ ...duplicate, otherExpenseId: first.body.id }])
    expect((await ada.read(first.body.id)).body.findings).toEqual([{ ...duplicate, otherExpenseId: second.body.id }])
    expect(kindsOf(await ada.buy({ ...buy, merchant: 'Bistro' }))).toEqual([])
    expect(kindsOf(await ada.buy({ ...buy, spentOn: '2026-12-23' }))).toEqual([])
    expect(kindsOf(await ben.buy(buy))).toEqual([])
  })

  test('of someone else says that the file was sent, and not in which expense', async () => {
    const file = randomUUID()
    const receiptId = await seedReceipt(superDb, swiss.id, ben.id, file)
    const { body } = await ben.buy({ ...lunch, receiptId })
    const send = async () => ada.buy({ ...dinner, receiptId: await seedReceipt(superDb, swiss.id, ada.id, file) })
    // Until it is sent, it is the business of its owner alone.
    const mine = await send()
    expect(mine.body.findings).toEqual([])
    await superDb.update(expense).set({ lockedAt: new Date() }).where(eq(expense.id, body.id))
    expect((await ada.read(mine.body.id)).body.findings).toEqual([{ ...duplicate, otherExpenseId: null }])
    expect((await ben.read(body.id)).body.findings).toEqual([])
  })

  test('is not one of an expense that was reversed, nor of a withdrawn one', async () => {
    const buy = { ...lunch, merchant: 'Café du Port', amount: 2222, lines: [{ vatRate: 810, gross: 2222 }] }
    const same = { ...buy, lines: [{ gross: 2222, vat: 166 }], spentOn: '2026-12-24' }
    const paid = await seedReport(superDb, swiss.id, ada.id, { state: 'reviewed', expenses: [same] })
    const { body } = await ada.buy(buy)
    expect(body.findings).toEqual([{ ...duplicate, otherExpenseId: paid.expenseIds[0] }])
    await seedReversal(superDb, swiss.id, paid.id)
    expect(kindsOf(await ada.read(body.id))).toEqual([])

    const again = await ada.buy(buy)
    expect(again.body.findings).toEqual([{ ...duplicate, otherExpenseId: body.id }])
    const gone = { lockedAt: new Date(), withdrawnAt: new Date() }
    await superDb.update(expense).set(gone).where(eq(expense.id, body.id))
    expect(kindsOf(await ada.read(again.body.id))).toEqual([])
  })
})

describe('what was read on the receipt', () => {
  const sure = <T>(value: T) => ({ value, certain: true })
  const fields = {
    merchant: sure('Café'),
    merchantLatin: null,
    country: sure('CH'),
    date: sure('2026-12-24'),
    datePrinted: '24.12.26',
    total: sure(4650),
    currency: sure('CHF'),
    taxes: sure([{ label: 'TVA', rate: 810, amount: 348 }]),
    tip: sure(0),
    kind: sure('meal'),
    language: 'fr',
  }
  const readAs = async (changes: object) => {
    const receiptId = await seedReceipt(superDb, swiss.id, ada.id)
    const row = { companyId: swiss.id, receiptId, provider: 'anthropic', state: 'done' } as const
    const old = { ...fields, total: sure(1) }
    await superDb.insert(reading).values([
      { ...row, fields: old, finishedAt: new Date('2026-12-24T10:00:00Z') },
      { ...row, fields: { ...fields, ...changes }, finishedAt: new Date('2026-12-24T11:00:00Z') },
    ])
    return receiptId
  }

  /** Sends a lunch as it was read, but for `changes`. The place is another one each time, so nothing is there twice. */
  const buyRead = async (merchant: string, changes: object = {}) =>
    ada.buy({ ...lunch, merchant, receiptId: await readAs({ merchant: sure(merchant), ...changes }) })

  test('gives the date as printed, and nothing to flag when the last reading says the same', async () => {
    const { body } = await buyRead('Café')
    expect(body).toMatchObject({ datePrinted: '24.12.26', findings: [] })
  })

  test('is flagged with both values when it said something else, or when the person confirmed what it doubted', async () => {
    const { body: other } = await buyRead('Bistro', { total: sure(4560) })
    expect(other.findings).toEqual([
      {
        kind: 'differs-from-reading',
        level: 'warn',
        detail: { fields: [{ field: 'amount', read: '45.60', sent: '46.50' }] },
        otherExpenseId: null,
        explanation: null,
      },
    ])
    const { body } = await buyRead('Brasserie', { total: { value: 4650, certain: false } })
    expect(body.findings).toEqual([])
    expect((await ada.change(body.id, { version: 1, confirmedFields: ['total'] })).body.findings).toMatchObject([
      { kind: 'doubted-by-reading', detail: { fields: [{ field: 'amount', read: '46.50', sent: '46.50' }] } },
    ])
  })
})

describe('the rules', () => {
  test('ask for a receipt, and for no delay', async () => {
    expect(kindsOf(await ada.buy({ ...lunch, receiptId: null }))).toEqual(['receipt-required'])
    // Ninety days before 26 December 2026.
    expect(kindsOf(await ada.buy({ ...lunch, spentOn: '2026-09-27' }))).toEqual([])
    expect(kindsOf(await ada.buy({ ...lunch, spentOn: '2026-09-26' }))).toEqual(['max-delay'])
  })

  test('say of an expense that was sent what they said then', async () => {
    const { id, expenseIds } = await seedReport(superDb, swiss.id, ada.id, { state: 'submitted', expenses: [{}] })
    const [expenseId = ''] = expenseIds
    const detail = { fields: [{ field: 'amount', read: '45.60', sent: '46.50' }] }
    const fixed = { kind: 'typed-by-hand' as const, level: 'warn' as const, explanation: 'It was a feast', detail }
    await superDb.insert(ruleFinding).values([
      { companyId: swiss.id, expenseId, round: 1, ...fixed },
      { companyId: swiss.id, expenseId, round: 2, kind: 'max-delay', level: 'warn' },
    ])
    // Without a receipt, the rules of today would ask for one.
    const { body } = await ada.read(expenseId)
    expect(body).toMatchObject({ reportId: id, findings: [{ ...fixed, otherExpenseId: null }] })
  })
})

describe('a change', () => {
  test('is made from the current version, by the owner', async () => {
    const { id } = (await ada.buy(lunch)).body
    expect((await ada.change(id, { version: 1, merchant: null, projectId: null })).body).toMatchObject({
      version: 2,
      merchant: null,
      missing: ['merchant'],
    })
    expect(await ada.change(id, { version: 1, note: 'x' })).toEqual(refused(409, 'CHANGED_MEANWHILE'))
    expect(await ada.change(id, { note: 'x' })).toEqual(refused(400, 'INVALID_REQUEST'))
    expect(await ada.change(id, { version: 2, companyAmount: 1 })).toEqual(refused(400, 'INVALID_REQUEST'))
    expect(await ada.change(id, { version: 2, currency: null })).toEqual(refused(400, 'INVALID_REQUEST'))
    const other = await buyersIn(server, superDb, 'CH')
    for (const stranger of [ben, other.first]) {
      expect(await stranger.read(id)).toEqual(refused(404, 'NOT_FOUND'))
      expect(await stranger.change(id, { version: 2 })).toEqual(refused(404, 'NOT_FOUND'))
      expect(await stranger.send('DELETE', `/expenses/${id}`)).toEqual(refused(404, 'NOT_FOUND'))
    }
  })

  test('at the same moment as 39 others from one version wins alone', async () => {
    const { id } = (await ada.buy(lunch)).body
    const answers = await Promise.all(
      Array.from({ length: 40 }, (_, index) => ada.change(id, { version: 1, note: `Edit ${index}` })),
    )
    expect(answers.filter(({ status }) => status === 200)).toHaveLength(1)
    expect(answers.filter(({ body }) => body.code === 'CHANGED_MEANWHILE')).toHaveLength(39)
    expect((await ada.read(id)).body.version).toBe(2)
  })

  test('keeps an archived category and project that it had', async () => {
    const categoryId = await seedCategory(superDb, swiss.id)
    const projectId = randomUUID()
    await superDb.insert(project).values({ id: projectId, companyId: swiss.id, name: projectId })
    const { id } = (await ada.buy({ ...lunch, categoryId, projectId })).body
    await superDb.update(category).set({ archivedAt: new Date() }).where(eq(category.id, categoryId))
    await superDb.update(project).set({ archivedAt: new Date() }).where(eq(project.id, projectId))
    expect(await ada.change(id, { version: 1, categoryId, projectId, note: 'x' })).toMatchObject({ status: 200 })
  })

  test('forgets the account that an accountant chose for a line that is no longer the same', async () => {
    const { id } = (await ada.buy(lunch)).body
    const chosen = async () => {
      const rows = await superDb.select().from(expenseLine).where(eq(expenseLine.expenseId, id))
      return rows.map(({ account }) => account)
    }
    await superDb.update(expenseLine).set({ account: '6640' }).where(eq(expenseLine.expenseId, id))
    await ada.change(id, { version: 1, note: 'x', lines: lunch.lines })
    expect(await chosen()).toEqual(['6640'])
    await ada.change(id, { version: 2, categoryId: await seedCategory(superDb, swiss.id) })
    expect(await chosen()).toEqual([null])
  })

  test('moves it between drafts, and not into or out of a report that was sent', async () => {
    const [one, two] = [await ada.newReport(), await ada.newReport()]
    const { id } = (await ada.buy({ ...lunch, reportId: one })).body
    expect((await ada.change(id, { version: 1, reportId: two })).body.reportId).toBe(two)
    expect((await ada.change(id, { version: 2, reportId: null })).body.reportId).toBeNull()
    expect((await ada.change(id, { version: 3, reportId: one.toUpperCase() })).body.reportId).toBe(one)
    await ada.submit(one)
    const locked = refused(409, 'REPORT_NOT_DRAFT')
    expect(await ada.change(id, { version: 4, reportId: null })).toEqual(locked)
    expect(await ada.change(id, { version: 4, note: 'x' })).toEqual(locked)
    expect(await ada.send('DELETE', `/expenses/${id}`)).toEqual(locked)
  })

  test('does not make a report larger than 500 expenses', async () => {
    const reportId = await ada.newReport()
    const row = { companyId: swiss.id, ownerId: ada.id, reportId, kind: 'purchase' as const }
    await superDb.insert(expense).values(Array.from({ length: 500 }, () => row))
    expect(await ada.buy({ ...lunch, reportId })).toEqual(refused(422, 'REPORT_FULL'))
  })
})

describe('deleting', () => {
  test('removes an expense that was never sent, with its receipt', async () => {
    const { id, receiptId } = (await ada.buy(lunch)).body
    expect(await ada.send('DELETE', `/expenses/${id}`)).toEqual({ status: 204, body: null })
    expect(await superDb.$count(expense, eq(expense.id, id))).toBe(0)
    expect(await superDb.$count(expenseLine, eq(expenseLine.expenseId, id))).toBe(0)
    expect(await superDb.$count(receipt, eq(receipt.id, receiptId))).toBe(0)
    const files = await superDb
      .select()
      .from(fileRemoval)
      .where(eq(fileRemoval.objectKey, `receipts/${receiptId}`))
    expect(files).toMatchObject([{ reason: 'deleted' }])
    expect(await ada.send('DELETE', `/expenses/${id}`)).toEqual(refused(404, 'NOT_FOUND'))
  })

  test('keeps a receipt that another expense holds too', async () => {
    const { id, receiptId } = (await ada.buy(lunch)).body
    const other = (await ada.buy({ ...lunch, receiptId })).body
    expect((await ada.send('DELETE', `/expenses/${id}`)).status).toBe(204)
    expect(await superDb.$count(receipt, eq(receipt.id, receiptId))).toBe(1)
    expect((await ada.read(other.id)).body.receiptId).toBe(receiptId)
  })

  test('withdraws one that was sent before', async () => {
    const reportId = await ada.newReport()
    const { id, receiptId } = (await ada.buy({ ...lunch, reportId })).body
    await ada.submit(reportId)
    await ada.giveBack(reportId)
    expect((await ada.read(id)).body.wasSent).toBe(true)
    expect(await ada.send('DELETE', `/expenses/${id}`)).toEqual({ status: 204, body: null })
    expect(await superDb.$count(receipt, eq(receipt.id, receiptId))).toBe(1)
    const [row] = await superDb.select().from(expense).where(eq(expense.id, id))
    expect(row).toMatchObject({ withdrawnAt: expect.any(Date), reportId: null, amount: 4650, version: 2 })
    expect(await ada.read(id)).toEqual(refused(404, 'NOT_FOUND'))
    expect(await ada.change(id, { version: 2 })).toEqual(refused(404, 'NOT_FOUND'))
    expect(await ada.buy({ ...lunch, id })).toEqual(refused(409, 'ID_ALREADY_USED'))
    expect(await countEvents(superDb, swiss.id, 'expense.withdrawn')).toBe(1)
  })
})

describe('a trip', () => {
  test('is read here, and changed here only in what is not of the trip', async () => {
    const { first: eve, categoryId } = await buyersIn(server, superDb, 'FR')
    const vehicleId = await eve.addVehicle()
    const id = await eve.addTrip(vehicleId, '2026-12-01', 100)
    const { body } = await eve.read(id)
    expect(body).toMatchObject({
      kind: 'mileage',
      amount: 6360,
      trip: { vehicleId, from: 'Lyon', to: 'Paris', metres: 100_000 },
      // It has no receipt to ask for, and no merchant.
      missing: ['categoryId'],
      findings: [],
    })
    for (const input of [{ amount: 1 }, { spentOn: '2026-12-02' }, { country: 'IT' }, { lines: [] }, { tip: null }]) {
      expect(await eve.change(id, { version: 1, ...input })).toEqual(refused(400, 'INVALID_REQUEST'))
    }
    expect((await eve.change(id, { version: 1, categoryId, note: 'x' })).body).toMatchObject({
      version: 2,
      amount: 6360,
      lines: [{ vatRate: 0, gross: 6360, vat: 0 }],
      missing: [],
    })
    expect(await eve.buy({ id })).toEqual(refused(409, 'ID_ALREADY_USED'))
    // The same way on the same day is likely the same trip, and another way is not.
    const again = await eve.addTrip(vehicleId, '2026-12-01', 100)
    await eve.addTrip(vehicleId, '2026-12-01', 100, { to: 'Nice' })
    expect((await eve.read(again)).body.findings).toMatchObject([{ kind: 'duplicate', otherExpenseId: id }])
    expect(await eve.send('DELETE', `/expenses/${id}`)).toEqual({ status: 204, body: null })
  })
})

describe('the list', () => {
  test('is that of the caller, from the last one, page by page', async () => {
    const { first: eve, second: max } = await buyersIn(server, superDb, 'CH', ['Eve', 'Max'])
    const reportId = await eve.newReport()
    const ids: string[] = []
    for (let index = 0; index < 5; index++) {
      const input = index < 2 ? { reportId } : {}
      ids.unshift((await eve.buy({ ...lunch, merchant: `Bar ${index}`, ...input })).body.id)
    }
    await max.buy(lunch)
    const list = async (query: string) => {
      const { status, body } = await eve.send('GET', `/expenses${query}`)
      expect(status).toBe(200)
      return { ids: body.expenses.map(({ id }: { id: string }) => id), next: body.next, expenses: body.expenses }
    }
    const whole = await list('')
    expect(whole).toMatchObject({ ids, next: null })
    expect(whole.expenses[0]).toEqual((await eve.read(ids[0] ?? '')).body)
    expect((await list('?report=none')).ids).toEqual(ids.slice(0, 3))
    expect((await list(`?report=${reportId}`)).ids).toEqual(ids.slice(3))
    const first = await list('?limit=2')
    const second = await list(`?limit=2&before=${first.next}`)
    const third = await list(`?limit=2&before=${second.next}`)
    expect([first.ids, second.ids, third.ids, third.next]).toEqual([ids.slice(0, 2), ids.slice(2, 4), [ids[4]], null])
    expect((await max.send('GET', `/expenses?report=${reportId}`)).body).toEqual({ expenses: [], next: null })
    for (const query of ['?report=all', '?limit=0', '?limit=101', '?before=x', '?owner=x']) {
      expect(await eve.send('GET', `/expenses${query}`), query).toEqual(refused(400, 'INVALID_REQUEST'))
    }
  })
})
