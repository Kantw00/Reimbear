import { randomUUID } from 'node:crypto'
import { COUNTRY_CODES, TIME_ZONES } from '@reimbear/core'
import { retentionYears } from '@reimbear/countries'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { accountingExport, exportItem, paymentBatch, reading } from '../src/db/accounting-schema.ts'
import { membership } from '../src/db/auth-schema.ts'
import { createDb, type Db, type Tx } from '../src/db/client.ts'
import {
  accountingSettings,
  expense,
  expenseChange,
  expenseLine,
  mileageTrip,
  mileageWay,
  notice,
  policy,
  policyAmount,
  receipt,
  reportSubmission,
  ruleFinding,
  vehicle,
} from '../src/db/expense-schema.ts'
import { companySettings } from '../src/db/schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import { errorCode } from '../src/error-code.ts'
import { cleanUp } from '../src/receipts/cleanup.ts'
import { seedBankAccount } from './support/accounting.ts'
import { putOnWay, seedCategory, seedWay } from './support/expenses.ts'
import { seedCompany, seedProvider, seedSession } from './support/identity.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { PASSWORD, type PrivacyCompany, privacyCompany, WORD } from './support/privacy.ts'
import { filesIn } from './support/receipts.ts'
import { readFields } from './support/report-company.ts'
import { eventsOf, expensesOf, reportOf } from './support/review.ts'
import { startTestServer } from './support/server.ts'

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
/** Every test has a company of its own. */
let acme: PrivacyCompany

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  server = await startTestServer(database)
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

beforeEach(async () => {
  acme = await privacyCompany(server, superDb)
})

type Erased = { reports: number; expenses: number; receipts: number }

/** Asks the database itself, as the business role can. */
const eraseDirectly = (company = acme.id, person: string | null = null, tx?: Tx): Promise<Erased | undefined> => {
  const ask = async (on: Tx) =>
    (await on.execute<Erased>(sql`select * from app.erase(${company}::uuid, ${person}::uuid, 1000)`)).rows[0]
  return tx ? ask(tx) : withCompany(server.deps.db, acme.id, ask)
}
const outcomeOf = (change: Promise<unknown>) =>
  change.then(
    () => 'ok',
    (error) => errorCode(error),
  )
const retention = async () => (await acme.ada.send('GET', '/privacy/retention')).body
const erase = (body: object) => acme.ada.send('POST', '/privacy/erase', { password: PASSWORD, ...body })
const eraseDue = async () => {
  const { reports, others } = await retention()
  return erase({ reports, others })
}

/** The tables of the company in which a text of Olga is left. */
async function placesOfTheWord(): Promise<string[]> {
  const tables = await superDb.execute<{ name: string }>(
    sql`select relname as name from pg_class where relnamespace = 'app'::regnamespace and relkind = 'r' order by 1`,
  )
  const places: string[] = []
  for (const { name } of tables.rows) {
    const found = await superDb.execute(sql`
      select from app.${sql.identifier(name)} as t where t.company_id = ${acme.id} and t::text ilike ${`%${WORD}%`}`)
    if (found.rows.length > 0) places.push(name)
  }
  return places
}

const accountsOfOlga = async () =>
  (
    await superDb.execute<{ id: string; state: string; end: string; isKept: boolean }>(sql`
      select id, state, iban_end as "end", details_encrypted <> '' as "isKept"
      from app.bank_account where company_id = ${acme.id} and owner_id = ${acme.olga.id}`)
  ).rows

const setRetainUntil = (day: string) =>
  superDb.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = 'replica'`)
    await tx.update(receipt).set({ retainUntil: day }).where(eq(receipt.companyId, acme.id))
  })
const inZurich = (days: number) => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date())
  return new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

/** A night may cost CHF 10.00, and a flight is to be booked ten weeks before. Returns a category for hotels. */
async function hotelsAreLimited(): Promise<string> {
  const flights = {
    shortFlightLevel: 'warn',
    shortFlightDays: 70,
    longFlightLevel: 'warn',
    longFlightDays: 70,
  } as const
  await superDb.insert(policy).values({ companyId: acme.id, hotelsLevel: 'warn', ...flights })
  await superDb.insert(policyAmount).values({ companyId: acme.id, subject: 'night', amount: 1_000 })
  return seedCategory(superDb, acme.id, { kind: 'hotel' })
}

/**
 * A report with a lunch that has a receipt, a trip and a comment, sent twice, corrected, reviewed, exported and paid
 * after a first payment was cancelled.
 */
async function wholeStory() {
  const { olga, marc, alan, must } = acme
  const receiptId = await acme.receipt()
  const fields = { ...readFields(), merchant: { value: `${WORD} as read`, certain: true } }
  await superDb.insert(reading).values({ companyId: acme.id, receiptId, state: 'done', provider: 'anthropic', fields })
  const lunch = await acme.expense({
    receiptId,
    categoryId: await hotelsAreLimited(),
    ...{ meal: 'dinner', people: 2, nights: 1, city: `${WORD} City`, cityId: 1, distanceKm: 6_201 },
    ...{ fromCity: `${WORD} Airport`, fromCityId: 2, toCity: `${WORD} Bay`, toCityId: 3 },
    ...{ travelsBy: 'flight', bookedOn: '2026-11-01', departsOn: '2026-12-24' },
  })
  const trip = await acme.expense({ kind: 'mileage', merchant: null, amount: 4500, tripMetres: 60_000 })
  await superDb
    .update(mileageTrip)
    .set({ fromPlace: `${WORD} street 1` })
    .where(eq(mileageTrip.expenseId, trip))
  await superDb.update(vehicle).set({ name: `Car of ${WORD}`, archivedAt: new Date() })
  const reportId = await acme.submitted([lunch, trip])
  await must(olga.send('POST', `/reports/${reportId}/comments`, { body: `Ask ${WORD}` }))
  await acme.refuse(reportId, `Who is ${WORD}?`)
  await acme.submit(reportId, [{ expenseId: lunch, kind: 'typed-by-hand', text: `Not the one of ${WORD}` }])
  await acme.approve(reportId)
  const [row] = await superDb.select().from(expense).where(eq(expense.id, lunch))
  const split = [
    { vatRate: 810, gross: 4000 },
    { vatRate: 0, gross: 650 },
  ]
  await must(alan.send('PATCH', `/review/expenses/${lunch}`, { version: row?.version, lines: split }))
  await acme.review(reportId)
  const { exportId, batchId } = await acme.paid(reportId)
  return { receiptId, lunch, trip, reportId, exportId, batchId, marc }
}

describe('after the legal period', () => {
  test('receipts and texts go, and amounts, accounts, entry numbers and hashes stay', async () => {
    const story = await wholeStory()
    const files = () => filesIn(server.env.FILES_DIR ?? '').filter((path) => path.includes(acme.id))
    const before = {
      report: await reportOf(superDb, story.reportId),
      expenses: await expensesOf(superDb, story.reportId),
      lines: await superDb.select().from(expenseLine).where(eq(expenseLine.expenseId, story.lunch)),
      submissions: await superDb.select().from(reportSubmission).where(eq(reportSubmission.reportId, story.reportId)),
      items: await superDb.select().from(exportItem).where(eq(exportItem.companyId, acme.id)),
      events: await eventsOf(superDb, acme.id),
    }
    const [kept] = await superDb.select().from(receipt).where(eq(receipt.id, story.receiptId))
    expect(files()).toHaveLength(1)
    const judged = () =>
      superDb
        .select()
        .from(ruleFinding)
        .where(and(eq(ruleFinding.expenseId, story.lunch), eq(ruleFinding.kind, 'policy-amount')))
    expect(await judged()).toMatchObject([
      { round: 1, detail: { policy: { city: `${WORD} City` } } },
      { round: 2, detail: { policy: { city: `${WORD} City` } } },
    ])
    const [told] = before.expenses.filter(({ id }) => id === story.lunch)
    expect(told?.policyAnswers).toMatchObject({ amounts: [{ rule: 'hotels' }], booking: { level: 'warn' } })
    // It names no city, which would outlive the one of the expense.
    expect(JSON.stringify(told?.policyAnswers)).not.toContain(WORD)
    expect(await placesOfTheWord()).toEqual([
      ...['approval', 'expense', 'mileage_trip', 'payment_batch', 'reading', 'receipt', 'report', 'report_comment'],
      ...['report_step', 'report_submission', 'rule_finding', 'vehicle'],
    ])

    await acme.age(11)
    // The ten years ended with last year.
    const dueSince = `${inZurich(0).slice(0, 4)}-01-01`
    expect(await retention()).toEqual({ retentionYears: 10, reports: 1, others: 0, dueSince, leavers: [] })
    expect(await eraseDue()).toEqual({
      status: 200,
      body: { reports: 1, expenses: 2, receipts: 1, more: false },
    })

    expect(await placesOfTheWord()).toEqual([])
    expect(await retention()).toMatchObject({ reports: 0, others: 0 })
    const after = await reportOf(superDb, story.reportId)
    const { number, total, currency, state, ownerId } = before.report
    expect(after).toMatchObject({ number, total, currency, state, ownerId, erasedAt: expect.any(Date) })
    const amounts = (rows: typeof before.expenses) =>
      rows.map(({ id, spentOn, amount, companyAmount, categoryId }) => [id, spentOn, amount, companyAmount, categoryId])
    expect(amounts(await expensesOf(superDb, story.reportId))).toEqual(amounts(before.expenses))
    expect(await superDb.select().from(expenseLine).where(eq(expenseLine.expenseId, story.lunch))).toEqual(before.lines)
    expect(await superDb.select().from(exportItem).where(eq(exportItem.companyId, acme.id))).toEqual(before.items)
    const submissions = await superDb
      .select()
      .from(reportSubmission)
      .where(eq(reportSubmission.reportId, story.reportId))
    expect(submissions.map(({ sha256 }) => sha256)).toEqual(before.submissions.map(({ sha256 }) => sha256))
    // The hash of the receipt outlives it: a copy that is found later can still be told from another one.
    expect(JSON.stringify(submissions)).toContain(kept?.sha256.toString('hex'))
    expect(JSON.stringify(submissions)).toContain('4650')
    // That of a merchant would tell the name to whoever tries a few. No submission ever had it.
    expect(JSON.stringify(before.submissions)).not.toContain('merchantSha256')
    for (const { merchantSha256, purchaseSha256, receiptSha256 } of await expensesOf(superDb, story.reportId)) {
      expect([merchantSha256, purchaseSha256, receiptSha256]).toEqual([null, null, null])
    }
    // Of what the policy asked for, the cities go with their numbers, and nothing else.
    const noCity = { city: null, cityId: null, fromCity: null, fromCityId: null, toCity: null, toCityId: null }
    const facts = { ...noCity, meal: 'dinner', people: 2, nights: 1, distanceKm: 6_201, departsOn: '2026-12-24' }
    const nothingSaid = { ...facts, policyAnswers: null }
    const [erased] = await superDb.select().from(expense).where(eq(expense.id, story.lunch))
    expect(erased).toMatchObject(nothingSaid)
    for (const { rule, detail } of await judged()) {
      expect([rule, detail]).toEqual([expect.objectContaining({ rule: 'hotels', max: 1_000 }), null])
    }
    for (const { content } of submissions) {
      expect(content).toMatchObject({
        expenses: expect.arrayContaining(
          [nothingSaid].map((row) => expect.objectContaining({ row: expect.objectContaining(row) })),
        ),
      })
    }
    const [change] = await superDb.select().from(expenseChange).where(eq(expenseChange.expenseId, story.lunch))
    expect(change).toMatchObject({ before: {}, after: {} })

    // The files that were written for the accounting and for the bank hold the same texts, and go with them.
    const [written] = await superDb.select().from(accountingExport).where(eq(accountingExport.id, story.exportId))
    const [batch] = await superDb.select().from(paymentBatch).where(eq(paymentBatch.id, story.batchId))
    expect([written?.entriesEncrypted.length, batch?.fileEncrypted.length]).toEqual([0, 0])
    expect(batch?.fileSha256).toHaveLength(32)
    for (const url of [`/exports/${story.exportId}/file?format=csv`, `/payments/${story.batchId}/file`]) {
      expect(await acme.alan.send('GET', url)).toEqual({ status: 404, body: { code: 'NOT_FOUND' } })
    }
    const { body } = await acme.alan.send('GET', '/payments')
    expect(body.batches).toMatchObject([
      { state: 'reimbursed', hasFile: false, total: before.report.total },
      { state: 'cancelled', hasFile: false, cancelReason: null, closedAt: expect.any(String) },
    ])

    // The files of the receipts leave the store seven days later, as those of any receipt that is deleted.
    await cleanUp(server.deps)
    expect(files()).toHaveLength(1)
    await superDb.execute(sql`update app.file_removal set remove_after = now() where company_id = ${acme.id}`)
    await cleanUp(server.deps)
    expect(files()).toEqual([])

    const events = await eventsOf(superDb, acme.id)
    expect(events).toEqual([
      ...before.events,
      {
        action: 'privacy.erased',
        actorId: acme.ada.id,
        targetId: null,
        data: { reports: 1, expenses: 2, receipts: 1 },
      },
    ])
    expect(await withCompany(server.deps.db, acme.id, (tx) => server.deps.audit.verifyLog(tx))).toEqual({ ok: true })

    // What is left can still be read, and nobody can write about it any more.
    expect(await acme.olga.send('GET', `/reports/${story.reportId}`)).toMatchObject({
      status: 200,
      body: { total: before.report.total },
    })
  })

  test('nothing goes one day before the date, whatever the call', async () => {
    const { reportId } = await wholeStory()
    const nothing = { reports: 0, expenses: 0, receipts: 0 }
    // Submitted ten years ago: the period of ten years ends with this year.
    await acme.age(10)
    expect(await retention()).toMatchObject({ reports: 0, others: 0 })
    expect(await eraseDirectly()).toEqual(nothing)
    expect(await erase({ reports: 0, others: 0 })).toEqual({ status: 200, body: { ...nothing, more: false } })
    expect(await erase({ reports: 1, others: 0 })).toEqual({ status: 409, body: { code: 'CHANGED_MEANWHILE' } })

    // Past the period, a receipt that is kept until today still keeps the whole report.
    await acme.age(1)
    await setRetainUntil(inZurich(0))
    expect(await eraseDirectly()).toEqual(nothing)
    expect((await reportOf(superDb, reportId)).title).toContain(WORD)
    await setRetainUntil(inZurich(-1))
    expect(await eraseDirectly()).toEqual({ reports: 1, expenses: 2, receipts: 1 })
  })

  test('the period of today counts when it is longer than the date of the receipt', async () => {
    await acme.review(await approved())
    await acme.age(11)
    // Not through the route, which would move the date of the receipt as well.
    const setYears = (retentionYears: number) =>
      superDb.update(accountingSettings).set({ retentionYears }).where(eq(accountingSettings.companyId, acme.id))
    await setYears(12)
    expect(await retention()).toMatchObject({ retentionYears: 12, reports: 0 })
    expect(await eraseDirectly()).toMatchObject({ reports: 0, receipts: 0 })
    // Never less than the country asks, whatever the settings hold.
    await setYears(1)
    await acme.age(-2)
    await setRetainUntil('2001-12-31')
    expect(await eraseDirectly()).toMatchObject({ reports: 0, receipts: 0 })
    await acme.age(2)
    expect(await eraseDirectly()).toMatchObject({ reports: 1, receipts: 1 })
  })

  async function approved(receiptId?: string): Promise<string> {
    const reportId = await acme.submitted([await acme.expense({ receiptId: receiptId ?? (await acme.receipt()) })])
    await acme.approve(reportId)
    return reportId
  }

  test('a receipt stays while a report that is kept holds it', async () => {
    const receiptId = await acme.receipt()
    await approved(receiptId)
    await acme.age(11)
    const second = await approved(receiptId)
    // The second submission moved the date of the receipt, so the first report waits with it.
    expect(await retention()).toMatchObject({ reports: 0 })
    await setRetainUntil('2001-12-31')
    expect(await eraseDirectly()).toEqual({ reports: 1, expenses: 1, receipts: 0 })
    expect((await expensesOf(superDb, second))[0]).toMatchObject({ receiptId, merchant: `${WORD} Café` })
    expect(await acme.olga.send('GET', `/receipts/${receiptId}`)).toMatchObject({ status: 200 })
  })

  test('an expense that was withdrawn goes too, and a receipt that was taken out of one', async () => {
    const [first, second] = [await acme.receipt(), await acme.receipt()]
    const withdrawn = await acme.expense({ receiptId: first })
    const reportId = await acme.submitted([withdrawn])
    await acme.refuse(reportId, 'Not this one')
    const [row] = await superDb.select().from(expense).where(eq(expense.id, withdrawn))
    await acme.must(acme.olga.send('PATCH', `/expenses/${withdrawn}`, { version: row?.version, receiptId: second }))
    await acme.must(acme.olga.send('DELETE', `/expenses/${withdrawn}`))
    await acme.age(11)
    // The report, then the expense that left it and the receipt that left the expense.
    expect(await retention()).toMatchObject({ reports: 1, others: 2 })
    expect((await eraseDue()).body).toMatchObject({ reports: 1, expenses: 1, receipts: 1, more: false })
    expect(await placesOfTheWord()).toEqual(['receipt'])
    const left = await superDb.select().from(receipt).where(eq(receipt.companyId, acme.id))
    // It was never submitted, so it is not kept for the accounts: Olga can delete it herself.
    expect(left).toMatchObject([{ id: second, lockedAt: null }])
    expect((await acme.olga.send('DELETE', `/receipts/${second}`)).status).toBe(204)
  })

  test.each([
    ['of a hotel', { city: `${WORD} City`, cityId: 1 }],
    ['from which somebody left', { fromCity: `${WORD} Airport`, fromCityId: 2 }],
    ['to which somebody went', { toCity: `${WORD} Bay`, toCityId: 3 }],
    ['that nobody said, and what the policy said of that,', { nights: 1 }],
  ])('a city %s goes too when nothing else is left of an expense in no report', async (_, cities) => {
    const id = await acme.expense({ ...cities, categoryId: await hotelsAreLimited() })
    const reportId = await acme.submitted([id])
    await acme.refuse(reportId, 'Not this one')
    const row = async () => (await superDb.select().from(expense).where(eq(expense.id, id)))[0]
    const nothing = { merchant: null, merchantLatin: null, note: null, attendees: [] }
    await acme.must(acme.olga.send('PATCH', `/expenses/${id}`, { version: (await row())?.version, ...nothing }))
    // Only the reading of a receipt writes it.
    await superDb.update(expense).set({ datePrinted: null }).where(eq(expense.id, id))
    await acme.must(acme.olga.send('DELETE', `/expenses/${id}`))
    expect(await row()).toMatchObject({ ...nothing, ...cities, reportId: null, withdrawnAt: expect.any(Date) })

    await acme.age(10)
    expect(await retention()).toMatchObject({ reports: 0, others: 0 })
    await acme.age(1)
    expect(await retention()).toMatchObject({ reports: 1, others: 1 })
    expect((await eraseDue()).body).toEqual({ reports: 1, expenses: 1, receipts: 0, more: false })
    const noCity = { city: null, cityId: null, fromCity: null, fromCityId: null, toCity: null, toCityId: null }
    expect(await row()).toMatchObject({ ...noCity, policyAnswers: null })
    expect(await placesOfTheWord()).toEqual([])
    expect(await retention()).toMatchObject({ reports: 0, others: 0 })
  })

  test('an old draft stays while it holds an expense that is not past its own date, or was never sent', async () => {
    const { olga, must } = acme
    const change = async (id: string, moved: { add?: string[]; remove?: string[] }) =>
      must(olga.send('PATCH', `/reports/${id}`, { version: await acme.versionOf(id), ...moved }))
    const nothing = { reports: 0, expenses: 0, receipts: 0 }
    const old = await acme.submitted([await acme.expense({ amount: 9900 })])
    await acme.refuse(old, 'Not this one')
    await acme.age(11)
    expect(await retention()).toMatchObject({ reports: 1 })

    // Sent this year in another report, came back, and was moved into the old draft.
    const trip = await acme.expense({ kind: 'mileage', merchant: null, amount: 4500, tripMetres: 60_000 })
    const recent = await acme.submitted([trip])
    await acme.refuse(recent, 'Not this one either')
    await change(recent, { remove: [trip] })
    await change(old, { add: [trip] })
    expect(await retention()).toMatchObject({ reports: 0, others: 0 })
    expect(await eraseDirectly()).toEqual(nothing)
    const places = () => superDb.select().from(mileageTrip).where(eq(mileageTrip.expenseId, trip))
    expect(await places()).toMatchObject([{ fromPlace: 'Geneva', toPlace: 'Lausanne' }])

    const receiptId = await acme.receipt()
    const lunch = await acme.expense({ receiptId, amount: 1200 })
    await change(old, { add: [lunch] })
    await acme.age(11)
    // The report in which the trip was sent goes at its date. The draft waits for the lunch, which was never sent.
    expect(await retention()).toMatchObject({ reports: 1, others: 0 })
    expect(await eraseDirectly()).toEqual({ ...nothing, reports: 1 })
    expect((await reportOf(superDb, old)).title).toContain(WORD)
    expect(await expensesOf(superDb, old)).toMatchObject([
      { amount: 9900, merchant: `${WORD} Café` },
      { id: trip, note: `Lunch with ${WORD}` },
      { id: lunch, merchant: `${WORD} Café`, receiptId },
    ])
    expect(await places()).toMatchObject([{ fromPlace: 'Geneva', toPlace: 'Lausanne' }])

    await change(old, { remove: [lunch] })
    expect((await eraseDue()).body).toMatchObject({ reports: 1, expenses: 2, receipts: 0 })
    expect(await places()).toMatchObject([{ fromPlace: '-', toPlace: '-' }])
    const [kept] = await superDb.select().from(expense).where(eq(expense.id, lunch))
    expect(kept).toMatchObject({ merchant: `${WORD} Café`, receiptId })
  })

  test('the way of a trip goes with its places, unless a trip that is kept has it too', async () => {
    const [own, shared] = await Promise.all(
      ['Home', 'Office'].map((name) => seedWay(superDb, acme.id, acme.olga.id, { fromPlace: `${name} of ${WORD}` })),
    )
    const trips: string[] = []
    for (const wayId of [own, shared, shared]) {
      const trip = await acme.expense({ kind: 'mileage', merchant: null, amount: 4500, tripMetres: 60_000 })
      await putOnWay(superDb, trip, wayId ?? '')
      trips.push(trip)
    }
    const [one = '', two = '', kept = ''] = trips
    const reportId = await acme.submitted([one, two])
    await acme.approve(reportId)
    await acme.review(reportId)
    const waysLeft = async () =>
      (await superDb.select().from(mileageWay).where(eq(mileageWay.companyId, acme.id))).map(({ id }) => id)
    expect(await waysLeft()).toHaveLength(2)

    await acme.age(11)
    expect((await eraseDue()).body).toMatchObject({ reports: 1, expenses: 2 })
    expect(await waysLeft()).toEqual([shared])
    const rows = await superDb.select().from(mileageTrip).where(eq(mileageTrip.companyId, acme.id))
    const now = new Map(rows.map((trip) => [trip.expenseId, trip]))
    const erased = { fromPlace: '-', toPlace: '-', wayId: null, measured: null, metres: 60_000 }
    expect([now.get(one), now.get(two)]).toMatchObject([erased, erased])
    expect(now.get(kept)).toMatchObject({ wayId: shared, fromPlace: `Office of ${WORD}` })
    const [sent] = await superDb.select().from(reportSubmission).where(eq(reportSubmission.reportId, reportId))
    expect(sent?.content).toMatchObject({ expenses: [{ trip: erased }, { trip: erased }] })
    expect(await placesOfTheWord()).toEqual(['expense', 'mileage_trip', 'mileage_way'])
  })

  test('of a trip in miles the distance stays as it was typed, and its places go', async () => {
    await superDb.update(companySettings).set({ distanceUnit: 'mile' }).where(eq(companySettings.companyId, acme.id))
    const trip = await acme.expense({ kind: 'mileage', merchant: null, amount: 4500, tripMetres: 60_000 })
    const reportId = await acme.submitted([trip])
    await acme.approve(reportId)
    await acme.review(reportId)
    await acme.age(11)
    expect((await eraseDue()).body).toMatchObject({ reports: 1, expenses: 1 })
    // 60 km / 1.609344 = 37.2823 miles
    const erased = { fromPlace: '-', toPlace: '-', metres: 60_000, hundredthsOfMile: 3_728 }
    expect(await superDb.select().from(mileageTrip).where(eq(mileageTrip.expenseId, trip))).toMatchObject([erased])
    const [sent] = await superDb.select().from(reportSubmission).where(eq(reportSubmission.reportId, reportId))
    expect(sent?.content).toMatchObject({ expenses: [{ trip: erased }] })
  })

  test('accounts and vehicles that are no longer used go, also those that nothing was ever paid to', async () => {
    const seed = (state: 'refused' | 'replaced' | 'confirmed') =>
      seedBankAccount(superDb, acme.id, acme.olga.id, { state, details: { name: WORD } })
    const [refused, replaced, used] = [await seed('refused'), await seed('replaced'), await seed('confirmed')]
    const car = { companyId: acme.id, ownerId: acme.olga.id, kind: 'car' as const, registration: 'GE 1' }
    const [sold, driven] = [randomUUID(), randomUUID()]
    await superDb.insert(vehicle).values([
      { ...car, id: sold, name: `Old car of ${WORD}`, archivedAt: new Date() },
      { ...car, id: driven, name: `Car of ${WORD}` },
    ])
    await acme.age(10)
    expect(await retention()).toMatchObject({ reports: 0, others: 0 })
    await eraseDirectly()
    expect((await accountsOfOlga()).every(({ isKept }) => isKept)).toBe(true)

    await acme.age(1)
    expect(await retention()).toMatchObject({ reports: 0, others: 3 })
    expect(await eraseDue()).toMatchObject({ status: 200, body: { more: false } })
    expect(await retention()).toMatchObject({ reports: 0, others: 0 })
    const accounts = await accountsOfOlga()
    expect(accounts).toHaveLength(3)
    expect(accounts).toEqual(
      expect.arrayContaining([
        { id: refused, state: 'refused', end: '----', isKept: false },
        { id: replaced, state: 'replaced', end: '----', isKept: false },
        { id: used, state: 'confirmed', end: '7766', isKept: true },
      ]),
    )
    const vehicles = await superDb.select().from(vehicle).where(eq(vehicle.companyId, acme.id))
    expect(vehicles.find(({ id }) => id === sold)).toMatchObject({ name: '-', registration: '-' })
    expect(vehicles.find(({ id }) => id === driven)).toMatchObject({ name: `Car of ${WORD}`, registration: 'GE 1' })
  })

  test('a refused account that was erased is shown to nobody', async () => {
    await seedBankAccount(superDb, acme.id, acme.olga.id, { state: 'refused', details: { name: WORD } })
    const shown = async () => (await acme.olga.send('GET', '/bank-account')).body
    expect(await shown()).toMatchObject({ confirmed: null, pending: null, refused: { name: WORD } })
    await acme.age(11)
    expect(await eraseDue()).toMatchObject({ status: 200, body: { more: false } })
    expect(await shown()).toEqual({ confirmed: null, pending: null, refused: null, held: null })
    // The next one is compared with nothing.
    await seedBankAccount(superDb, acme.id, acme.olga.id, { state: 'pending' })
    const waiting = await acme.alan.send('GET', '/bank-accounts/pending')
    expect(waiting.body.accounts).toMatchObject([{ changed: false, previousEnd: null, paidEnd: null }])
  })

  test('a report that is sent again after that is erased again at its own date', async () => {
    const id = await acme.submitted([await acme.expense()])
    await acme.refuse(id, 'Too old')
    await acme.age(11)
    expect(await eraseDirectly()).toMatchObject({ reports: 1, expenses: 1 })
    const [held] = await expensesOf(superDb, id)
    await acme.must(
      acme.olga.send('PATCH', `/expenses/${held?.id}`, { version: held?.version, merchant: `New ${WORD}` }),
    )
    await acme.submit(id)
    expect(await acme.marc.send('GET', `/reports/${id}`)).toMatchObject({ status: 200 })
    expect(await eraseDirectly()).toMatchObject({ reports: 0, expenses: 0 })
    await acme.age(11)
    expect(await eraseDirectly()).toMatchObject({ reports: 1, expenses: 1 })
    expect(await placesOfTheWord()).toEqual([])
  })
})

test('one request erases some hundreds of reports, so that whoever waits sees how far it is', async () => {
  const reportId = await acme.submitted([await acme.expense()])
  await superDb.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = 'replica'`)
    await tx.execute(sql`
      with copy as (
        insert into app.report
        select c.* from app.report as r, generate_series(1, 349) as n, jsonb_populate_record(
          r, jsonb_build_object('id', gen_random_uuid(), 'number', r.number + n)
        ) as c
        where r.company_id = ${acme.id} and r.id = ${reportId}
        returning id
      ), sent as (
        insert into app.report_submission
        select c.* from copy, app.report_submission as s, jsonb_populate_record(
          s, jsonb_build_object('report_id', copy.id)
        ) as c
        where s.company_id = ${acme.id} and s.report_id = ${reportId}
      )
      insert into app.expense
      select c.* from copy, app.expense as e, jsonb_populate_record(
        e, jsonb_build_object('id', gen_random_uuid(), 'report_id', copy.id)
      ) as c
      where e.company_id = ${acme.id} and e.report_id = ${reportId}`)
  })
  await acme.age(11)
  expect(await retention()).toMatchObject({ reports: 350, others: 0 })
  expect((await eraseDue()).body).toEqual({ reports: 300, expenses: 300, receipts: 0, more: true })
  expect(await retention()).toMatchObject({ reports: 50, others: 0 })
  expect((await eraseDue()).body).toEqual({ reports: 50, expenses: 50, receipts: 0, more: false })
})

describe('the function that erases', () => {
  test('refuses another company, and works for none without one', async () => {
    const other = (await seedCompany(superDb)).id
    expect(await outcomeOf(eraseDirectly(other))).toBe('RB017')
    const outside = server.deps.db.execute(sql`select * from app.erase(${acme.id}::uuid, null, 10)`)
    expect(await outcomeOf(outside)).toBe('RB017')
    expect(await outcomeOf(eraseDirectly(acme.id, acme.olga.id))).toBe('RB018')
  })

  test('takes no more reports at once than it is asked, a reversal like any other', async () => {
    const reportId = await acme.submitted([await acme.expense({ receiptId: await acme.receipt() })])
    await acme.approve(reportId)
    await acme.review(reportId)
    const reversal = { id: randomUUID(), reason: `Not by ${WORD}` }
    await acme.must(acme.alan.send('POST', `/review/${reportId}/reverse`, reversal))
    await acme.age(11)
    const one = () =>
      withCompany(server.deps.db, acme.id, (tx) =>
        tx.execute<Erased>(sql`select * from app.erase(${acme.id}::uuid, null, 1)`),
      )
    // Both hold the receipt, which goes with the second.
    expect((await one()).rows).toEqual([{ reports: 1, expenses: 1, receipts: 0 }])
    expect((await one()).rows).toEqual([{ reports: 1, expenses: 1, receipts: 1 }])
    expect((await one()).rows).toEqual([{ reports: 0, expenses: 0, receipts: 0 }])
    expect(await placesOfTheWord()).toEqual([])
    expect((await expensesOf(superDb, reversal.id))[0]).toMatchObject({ kind: 'reversal', amount: -4650 })
  })

  test('leaves the rows of the other companies as they are', async () => {
    const reportId = await acme.submitted([await acme.expense({ receiptId: await acme.receipt() })])
    await acme.age(11)
    const older = acme
    acme = await privacyCompany(server, superDb)
    expect(await eraseDirectly()).toEqual({ reports: 0, expenses: 0, receipts: 0 })
    expect((await reportOf(superDb, reportId)).title).toContain(WORD)
    acme = older
    expect(await eraseDirectly()).toEqual({ reports: 1, expenses: 1, receipts: 1 })
  })

  test('is the only way: the business role itself removes no receipt and changes no text', async () => {
    const id = await acme.submitted([await acme.expense({ receiptId: await acme.receipt() })])
    await acme.age(11)
    const refused = async (change: (tx: Tx) => Promise<unknown>) =>
      outcomeOf(withCompany(server.deps.db, acme.id, change))
    const [held] = await expensesOf(superDb, id)
    expect(await refused((tx) => tx.delete(receipt))).toBe('RB013')
    expect(await refused((tx) => tx.update(expense).set({ merchant: null }))).toBe('RB011')
    expect(await refused((tx) => tx.update(reportSubmission).set({ content: {} }))).toBe('42501')
    expect(await refused((tx) => tx.execute(sql`select app.erase_receipts(${acme.id}::uuid, '{}')`))).toBe('42501')
    expect(held?.merchant).toContain(WORD)
  })

  test('counts the years of each country as Reimbear does, in its time zone', async () => {
    for (const country of COUNTRY_CODES) {
      await superDb.update(companySettings).set({ country }).where(eq(companySettings.companyId, acme.id))
      const rule = await withCompany(server.deps.db, acme.id, (tx) =>
        tx.execute(sql`select years, time_zone as "timeZone" from app.retention_rule`),
      )
      expect(rule.rows, country).toEqual([{ years: retentionYears(country), timeZone: TIME_ZONES[country] }])
    }
  })
})

describe('the confirmation', () => {
  test('takes the password, and the numbers that the administrator saw', async () => {
    await acme.submitted([await acme.expense()])
    await acme.age(11)
    const body = { reports: 1, others: 0 }
    const ask = (more: object, who = acme.ada) => who.send('POST', '/privacy/erase', { ...body, ...more })
    expect(await ask({})).toEqual({ status: 403, body: { code: 'PROOF_NEEDED' } })
    expect(await ask({ password: 'wrong' })).toEqual({ status: 403, body: { code: 'INVALID_CREDENTIALS' } })
    expect(await ask({ password: PASSWORD, reports: 2 })).toEqual({ status: 409, body: { code: 'CHANGED_MEANWHILE' } })
    const accountant = await acme.withPassword('Aldo', ['accountant'])
    expect(await ask({ password: PASSWORD }, accountant)).toEqual({ status: 403, body: { code: 'FORBIDDEN' } })
    expect(await ask({ password: PASSWORD })).toMatchObject({ status: 200, body: { reports: 1 } })
    expect((await ask({ password: PASSWORD })).status).toBe(409)
  })

  test('an erasure that finds nothing is no event', async () => {
    expect((await erase({ reports: 0, others: 0 })).status).toBe(200)
    expect((await eventsOf(superDb, acme.id)).map(({ action }) => action)).not.toContain('privacy.erased')
  })
})

describe('someone who has left', () => {
  const leave = () =>
    superDb
      .update(membership)
      .set({ removedAt: new Date() })
      .where(and(eq(membership.companyId, acme.id), eq(membership.userId, acme.olga.id)))

  test('loses at once all that was never submitted, and what was submitted is kept', async () => {
    const { olga, must } = acme
    const sent = await acme.submitted([await acme.expense({ receiptId: await acme.receipt(), tripMetres: 1000 })])
    const [draft, loose] = [await acme.expense({ receiptId: await acme.receipt() }), await acme.expense()]
    await acme.expense({ tripMetres: 2000 })
    await must(olga.send('POST', '/reports', { id: randomUUID(), title: `Draft of ${WORD}`, expenseIds: [draft] }))
    await must(olga.send('POST', '/vehicles', { id: randomUUID(), name: WORD, registration: 'GE 1', kind: 'car' }))
    await acme.receipt()
    await seedBankAccount(superDb, acme.id, olga.id, { details: { name: WORD } })
    expect(await retention()).toMatchObject({ leavers: [] })
    expect(await erase({ userId: olga.id })).toEqual({ status: 409, body: { code: 'PERSON_STILL_ACTIVE' } })
    expect(await erase({ userId: randomUUID() })).toEqual({ status: 422, body: { code: 'UNKNOWN_PERSON' } })

    await leave()
    const [person] = (await retention()).leavers
    expect(person).toEqual({
      ...{ userId: olga.id, name: 'Olga', email: expect.stringContaining('@') },
      ...{ reports: 1, expenses: 3, receipts: 2, erasable: true },
    })
    expect(await erase({ userId: olga.id })).toEqual({
      status: 200,
      body: { reports: 1, expenses: 3, receipts: 2, more: false },
    })
    expect(await superDb.$count(expense, eq(expense.id, loose))).toBe(0)
    expect((await reportOf(superDb, sent)).title).toContain(WORD)
    expect((await expensesOf(superDb, sent))[0]?.receiptId).not.toBeNull()
    expect(await superDb.$count(receipt, eq(receipt.companyId, acme.id))).toBe(1)
    const own = async (table: string) =>
      (await superDb.execute(sql`select from app.${sql.identifier(table)} where company_id = ${acme.id}`)).rows.length
    // The vehicle of the trip that was sent, and the account that the report has to be paid to.
    expect([await own('vehicle'), await own('bank_account')]).toEqual([1, 1])
    // Who approves the report that waits is still found.
    expect((await acme.marc.send('GET', '/approvals')).body.reports).toHaveLength(1)
    // Olga stays in the list, because she can still ask for her data.
    const nothing = { reports: 0, expenses: 0, receipts: 0, erasable: false }
    expect(await retention()).toMatchObject({ dueSince: null, leavers: [{ userId: olga.id, ...nothing }] })
    const last = (await eventsOf(superDb, acme.id)).at(-1)
    expect(last).toMatchObject({ action: 'privacy.erased', actorId: acme.ada.id, targetId: olga.id })
  })

  test('loses the ways that no trip needs, also when there is nothing else', async () => {
    const { olga } = acme
    const trip = await acme.expense({ kind: 'mileage', merchant: null, amount: 4500, tripMetres: 60_000 })
    const [needed, unused] = [await seedWay(superDb, acme.id, olga.id), await seedWay(superDb, acme.id, olga.id)]
    const ofMarc = await seedWay(superDb, acme.id, acme.marc.id)
    await putOnWay(superDb, trip, needed)
    await acme.submitted([trip])
    await superDb.delete(notice).where(eq(notice.companyId, acme.id))
    await leave()
    const nothing = { reports: 0, expenses: 0, receipts: 0 }
    expect((await retention()).leavers).toMatchObject([{ ...nothing, erasable: true }])
    expect((await erase({ userId: olga.id })).body).toMatchObject(nothing)
    expect((await retention()).leavers).toMatchObject([{ ...nothing, erasable: false }])
    const left = await superDb.select().from(mileageWay).where(eq(mileageWay.companyId, acme.id))
    expect(left.map(({ id }) => id).sort()).toEqual([needed, ofMarc].sort())
    expect(left.map(({ id }) => id)).not.toContain(unused)
  })

  test('is told from someone of the same name by the email address', async () => {
    const other = await acme.withPassword('Olga', ['employee'])
    await leave()
    await superDb.update(membership).set({ removedAt: new Date() }).where(eq(membership.userId, other.id))
    const people = await superDb.execute(
      sql`select id as "userId", name, email from auth."user" where id in (${acme.olga.id}, ${other.id})`,
    )
    expect(people.rows).toMatchObject([{ name: 'Olga' }, { name: 'Olga' }])
    const { leavers } = await retention()
    expect(leavers).toHaveLength(2)
    expect(leavers).toEqual(expect.arrayContaining(people.rows.map((person) => expect.objectContaining(person))))
  })

  test('has no bank account left once nothing is owed, nor after the last report that was paid', async () => {
    const { reportId } = await wholeStory()
    await seedBankAccount(superDb, acme.id, acme.olga.id, { state: 'pending', details: { name: WORD } })
    await leave()
    expect((await retention()).leavers).toMatchObject([{ userId: acme.olga.id, reports: 0, erasable: true }])
    expect((await erase({ userId: acme.olga.id })).status).toBe(200)
    expect(await accountsOfOlga()).toMatchObject([{ state: 'confirmed', end: '7766', isKept: true }])
    await acme.age(11)
    expect((await eraseDue()).body).toMatchObject({ reports: 1 })
    expect(await accountsOfOlga()).toMatchObject([{ state: 'replaced', end: '----', isKept: false }])
    expect((await reportOf(superDb, reportId)).erasedAt).toBeInstanceOf(Date)
  })

  test('leaves no account and no vehicle behind when the reports were erased before', async () => {
    await wholeStory()
    await superDb.update(vehicle).set({ archivedAt: null }).where(eq(vehicle.companyId, acme.id))
    await acme.age(11)
    expect((await eraseDue()).body).toMatchObject({ reports: 1 })
    // Olga still works here, and is paid to this account.
    expect(await accountsOfOlga()).toMatchObject([{ state: 'confirmed', isKept: true }])
    expect(await placesOfTheWord()).toEqual(['vehicle'])
    expect(await retention()).toMatchObject({ reports: 0, others: 0 })

    await leave()
    expect(await retention()).toMatchObject({ reports: 0, others: 2 })
    expect((await erase({ userId: acme.olga.id })).status).toBe(200)
    expect(await retention()).toMatchObject({ reports: 0, others: 2, leavers: [{ erasable: false }] })
    expect((await eraseDue()).status).toBe(200)
    expect(await accountsOfOlga()).toMatchObject([{ state: 'replaced', end: '----', isKept: false }])
    expect(await placesOfTheWord()).toEqual([])
    expect(await retention()).toMatchObject({ reports: 0, others: 0, dueSince: null, leavers: [{ erasable: false }] })
  })
})

test('an administrator from single sign-on needs a sign-in of the last ten minutes', async () => {
  const provider = await seedProvider(superDb, acme.id)
  const sso = { providerId: provider.id, companyId: acme.id }
  const ask = async (createdMinutesAgo: number) => {
    const { cookie } = await seedSession(superDb, acme.ada.id, 'saml', { sso, createdMinutesAgo })
    const body = { reports: 0, others: 0 }
    return (await server.call('POST', '/api/privacy/erase', { cookie, company: acme.id, body })).statusCode
  }
  expect(await ask(11)).toBe(403)
  expect(await ask(1)).toBe(200)
})
