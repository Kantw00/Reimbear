import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createDb, type Db } from '../src/db/client.ts'
import { accountingSettings, expense, report } from '../src/db/expense-schema.ts'
import { seedCategory, seedExpense, seedManager } from './support/expenses.ts'
import { driver } from './support/mileage.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { reportOf, reviewIn } from './support/review.ts'
import { startTestServer } from './support/server.ts'

// Trips that go the whole way, are taken back by accounting, and are sent again.

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>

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

/** Olga drives, Mia approves and Alan reviews. */
async function companyOf(country: 'FR' | 'IE', optionId: string) {
  const company = await reviewIn(server, superDb, country)
  const { olga, alan } = company
  const mia = await company.join('Mia', ['manager'])
  await seedManager(superDb, company.id, olga.id, mia.id)
  const categoryId = await seedCategory(superDb, company.id, { account: '625100', accountName: 'Travel' })
  const drive = driver(server, superDb, olga)
  const car = await drive.addVehicle({ optionId })
  await superDb.insert(accountingSettings).values({ companyId: company.id }).onConflictDoNothing()
  await superDb
    .update(accountingSettings)
    .set({ employeesAccount: '421000', employeesAccountName: 'Staff', journal: 'EXP', journalName: 'Expenses' })
    .where(eq(accountingSettings.companyId, company.id))

  const rowOf = async (id: string) => {
    const [row] = await superDb.select().from(expense).where(eq(expense.id, id))
    if (!row?.reportId) throw new Error('The trip is in no report')
    const [held] = await superDb.select().from(report).where(eq(report.id, row.reportId))
    return { ...row, reportId: row.reportId, reportVersion: held?.version ?? 0 }
  }
  const ok = async (sent: Promise<{ status: number; body: ReturnType<typeof JSON.parse> }>) => {
    const { status, body } = await sent
    expect(status, JSON.stringify(body)).toBeLessThan(300)
    return body
  }
  /** Sends a trip on its own, and returns it with its amount and what whoever approves reads of it. */
  const send = async (km: number, spentOn = '2026-03-02') => {
    const id = await drive.addTrip(car, spentOn, km, { categoryId })
    const { results } = await ok(
      olga.send('POST', '/expenses/submit', { expenses: [{ id, version: 1 }], explanations: [] }),
    )
    expect(results[0].code).toBeNull()
    const { amount, reportId } = await rowOf(id)
    const { expenses } = await ok(mia.send('GET', `/reports/${reportId}`))
    const flags = expenses[0].findings.map(({ kind }: { kind: string }) => kind)
    return { id, reportId, amount, flags: flags.filter((kind: string) => kind !== 'max-delay') }
  }
  const approve = async (id: string) => {
    const { reportId, reportVersion } = await rowOf(id)
    await ok(mia.send('POST', `/approvals/${reportId}/approve`, { version: reportVersion }))
  }
  const review = async (id: string) => {
    await approve(id)
    const { reportId } = await rowOf(id)
    const { results } = await company.complete(reportId).then(({ body }) => body)
    expect(results).toEqual([{ id: reportId, code: null, lines: [] }])
  }
  const takeBack = async (id: string) => {
    await review(id)
    const { reportId } = await rowOf(id)
    await ok(alan.send('POST', `/review/${reportId}/reverse`, { id: randomUUID(), reason: 'The wrong day' }))
  }
  const year = async () => {
    const { vehicles } = await ok(alan.send('GET', '/mileage/years/2026'))
    return vehicles.map(({ paid, scale, difference }: Record<string, number>) => ({ paid, scale, difference }))
  }
  const estimate = async (km: number) =>
    ok(olga.send('POST', '/mileage/estimate', { vehicleId: car, spentOn: '2026-03-02', metres: km * 1_000 }))
  return { ...company, mia, categoryId, car, drive, ok, send, approve, review, takeBack, year, estimate, rowOf }
}

// 5 fiscal horsepower: d x 0.636 up to 5,000 km, d x 0.357 + 1,395 up to 20,000 km.
// https://www.service-public.gouv.fr/particuliers/actualites/A14686
describe('in France, two trips of 4,000 km', () => {
  test('are owed 4,251.00, also after the first was taken back and sent again', async () => {
    const acme = await companyOf('FR', 'car-5-cv')
    const [first, second] = [await acme.send(4_000), await acme.send(4_000)]
    expect([first.amount, second.amount]).toEqual([254_400, 170_700])
    expect([first.flags, second.flags]).toEqual([[], []])
    await acme.takeBack(first.id)
    // Accounting sees that the trip that is left was paid by the wrong part.
    expect(await acme.year()).toEqual([{ paid: 170_700, scale: 254_400, difference: -83_700 }])
    // What the driver is told before the trip is sent.
    expect(await acme.estimate(4_000)).toMatchObject({
      ...{ amount: 254_400, metresBefore: 4_000_000 },
      year: { metres: 8_000_000, scale: 425_100, paid: 170_700, alone: 170_700 },
    })

    const again = await acme.send(4_000)
    expect(again).toMatchObject({ amount: 254_400, flags: ['mileage-year-set-right'] })
    expect((await acme.rowOf(second.id)).amount).toBe(170_700)
    expect(await acme.year()).toEqual([{ paid: 425_100, scale: 425_100, difference: 0 }])
  })

  test('are owed the same after the second was taken back and sent again', async () => {
    const acme = await companyOf('FR', 'car-5-cv')
    await acme.send(4_000)
    const second = await acme.send(4_000)
    await acme.takeBack(second.id)
    const estimate = await acme.estimate(4_000)
    expect(estimate).toMatchObject({ amount: 170_700, year: null })
    expect(await acme.send(4_000)).toMatchObject({ amount: 170_700, flags: [] })
    expect(await acme.year()).toEqual([{ paid: 425_100, scale: 425_100, difference: 0 }])
  })

  test('a small correction is no reason to look', async () => {
    const acme = await companyOf('FR', 'car-5-cv')
    const first = await acme.send(100)
    await acme.send(5_000)
    await acme.takeBack(first.id)
    // 5,100 km were paid 3,215.70, less 63.60 for the first trip: 27.90 is missing for 5,000 km.
    expect(await acme.year()).toMatchObject([{ difference: -2_790 }])
    // 1,000 x 0.357 is 357.00.
    expect(await acme.send(1_000)).toMatchObject({ amount: 35_700 + 2_790, flags: [] })
    expect(await acme.year()).toMatchObject([{ difference: 0 }])
  })
})

// Up to 1,200 cc: 0.4180 up to 1,500 km, 0.7264 up to 5,500 km.
// https://www.revenue.ie/en/employing-people/employee-expenses/travel-and-subsistence/civil-service-rates.aspx
describe('in Ireland, where the second part of the scale pays more', () => {
  test('a trip can be owed less than nothing, and goes the whole way like any other', async () => {
    const acme = await companyOf('IE', 'car-up-to-1200-cc')
    const [first, second] = [await acme.send(1_500), await acme.send(4_000)]
    expect([first.amount, second.amount]).toEqual([62_700, 290_560])
    await acme.takeBack(first.id)
    // 4,000 km are worth 1,500 x 0.4180 + 2,500 x 0.7264 = 2,443.00.
    expect(await acme.year()).toEqual([{ paid: 290_560, scale: 244_300, difference: 46_260 }])

    // 100 x 0.7264 = 72.64, less the 462.60 that was too much.
    const third = await acme.send(100)
    expect(third).toMatchObject({ amount: 7_264 - 46_260, flags: ['mileage-year-set-right'] })
    expect(await acme.year()).toMatchObject([{ difference: 0 }])

    // Accounting can book it otherwise, and never change what it is worth.
    const { alan } = acme
    const { reportId } = await acme.rowOf(third.id)
    await acme.approve(third.id)
    const correct = async (line: object) => {
      const { version } = await acme.rowOf(third.id)
      return alan.send('PATCH', `/review/expenses/${third.id}`, { version, lines: [{ vatRate: 0, ...line }] })
    }
    expect(await correct({ gross: 7_264 - 46_260, account: '625100' })).toMatchObject({ status: 200 })
    expect(await correct({ gross: 7_264 - 46_260, vat: 1 })).toMatchObject({ status: 400 })
    expect(await correct({ gross: 100 })).toMatchObject({ status: 422, body: { code: 'LINES_DO_NOT_ADD_UP' } })
    expect((await acme.complete(reportId)).body.results).toMatchObject([{ code: null }])
    const id = randomUUID()
    await acme.ok(alan.send('POST', '/exports', { id, reportIds: [reportId] }))
    const ready = await acme.ok(alan.send('GET', '/payments/ready'))
    expect(ready.people).toMatchObject([{ total: 7_264 - 46_260, problems: ['PAYMENT_NEGATIVE'] }])
    // Nobody is paid the rest while this is left out.
    await acme.review(second.id)
    const other = await acme.rowOf(second.id)
    await acme.ok(alan.send('POST', '/exports', { id: randomUUID(), reportIds: [other.reportId] }))
    const today = new Date().toISOString().slice(0, 10)
    const body = { id: randomUUID(), executeOn: today, reportIds: [other.reportId], byHand: [acme.olga.id] }
    expect(await alan.send('POST', '/payments', body)).toMatchObject({
      status: 422,
      body: { code: 'REVERSAL_LEFT_OUT' },
    })
    expect((await acme.ok(alan.send('GET', '/payments/ready'))).people).toMatchObject([
      { total: 290_560 + 7_264 - 46_260, problems: ['NO_ACCOUNT'] },
    ])
  })

  test('a trip can be owed nothing, and is reviewed, exported and taken back all the same', async () => {
    const acme = await companyOf('IE', 'car-up-to-1200-cc')
    const first = await acme.send(1_500)
    await acme.send(4_000)
    await acme.takeBack(first.id)
    // 636.838 x 0.7264 is the 462.60 that was too much.
    const nothing = await acme.send(636.838)
    expect(nothing).toMatchObject({ amount: 0, flags: ['mileage-year-set-right'] })
    await acme.review(nothing.id)
    const id = randomUUID()
    await acme.ok(acme.alan.send('POST', '/exports', { id, reportIds: [nothing.reportId] }))
    await acme.ok(
      acme.alan.send('POST', `/review/${nothing.reportId}/reverse`, { id: randomUUID(), reason: 'The wrong day' }),
    )
    expect(await acme.year()).toMatchObject([{ difference: 46_260 }])
  })

  /** The year was paid 462.60 too much, so that the next trip of 100 km is worth 72.64 less that. */
  async function paidTooMuch() {
    const acme = await companyOf('IE', 'car-up-to-1200-cc')
    const first = await acme.send(1_500)
    const second = await acme.send(4_000)
    await acme.takeBack(first.id)
    return { ...acme, second }
  }
  const TAKES_BACK = 7_264 - 46_260

  test.each([
    { limit: 100_000, hotel: 120_000, needsSecond: true },
    { limit: 120_000, hotel: 120_000, needsSecond: false },
    // The report comes to less than nothing.
    { limit: 30_000, hotel: 35_000, needsSecond: true },
    { limit: 0, hotel: null, needsSecond: false },
  ])('above $limit, a hotel of $hotel beside such a trip needs a second approval: $needsSecond', async (row) => {
    const { limit, hotel, needsSecond } = row
    const { id: companyId, olga, mia, ok, drive, car, categoryId, join } = await paidTooMuch()
    const nina = await join('Nina', ['manager'])
    await superDb
      .update(accountingSettings)
      .set({ secondApprovalAbove: limit, secondApproverId: nina.id })
      .where(eq(accountingSettings.companyId, companyId))
    const expenseIds = [await drive.addTrip(car, '2026-03-02', 100, { categoryId })]
    if (hotel !== null) {
      const paid = { amount: hotel, currency: 'EUR', country: 'IE', categoryId, merchant: 'Hotel', lines: [{ vat: 0 }] }
      expenseIds.push(await seedExpense(superDb, companyId, olga.id, paid))
    }
    const id = randomUUID()
    await ok(olga.send('POST', '/reports', { id, title: 'Cork', expenseIds }))
    // What is owed and shown stays the sum of both.
    const total = (hotel ?? 0) + TAKES_BACK
    const sent = await ok(olga.send('POST', `/reports/${id}/submit`, { version: 1, explanations: [] }))
    expect(sent).toMatchObject({ total })
    await ok(mia.send('POST', `/approvals/${id}/approve`, { version: sent.version }))
    const reached = needsSecond ? { state: 'submitted', level: 2 } : { state: 'approved', level: 1 }
    expect(await reportOf(superDb, id)).toMatchObject({ total, needsSecond, ...reached })
  })

  test('whoever pays is told of what is owed back, before and after it is exported', async () => {
    const { alan, ok, send, approve, review, complete, second } = await paidTooMuch()
    const exportOf = ({ reportId }: { reportId: string }) =>
      ok(alan.send('POST', '/exports', { id: randomUUID(), reportIds: [reportId] }))
    const ready = async () => (await ok(alan.send('GET', '/payments/ready'))).people
    await review(second.id)
    await exportOf(second)
    // The first trip was taken back by the third report.
    const waiting = { total: 290_560, reports: [{ locked: false }] }
    expect(await ready()).toMatchObject([{ ...waiting, reversalsNotExported: [3] }])

    const third = await send(100)
    await approve(third.id)
    // Accounting may still return it.
    expect(await ready()).toMatchObject([{ ...waiting, reversalsNotExported: [3] }])
    const { reportId } = third
    const { number } = await reportOf(superDb, reportId)
    expect((await complete(reportId)).body.results).toMatchObject([{ code: null }])
    expect(await ready()).toMatchObject([{ ...waiting, reversalsNotExported: [3, number] }])

    await exportOf(third)
    expect(await ready()).toMatchObject([
      {
        total: 290_560 + TAKES_BACK,
        reversalsNotExported: [3],
        reports: [
          { id: second.reportId, locked: false },
          { id: reportId, amount: TAKES_BACK, locked: true },
        ],
      },
    ])
  })
})
