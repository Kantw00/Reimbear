import { randomUUID } from 'node:crypto'
import { todayIn } from '@reimbear/core'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { createDb, type Db } from '../src/db/client.ts'
import { category, expense, expenseTax, notice, receipt, report, reportStep } from '../src/db/expense-schema.ts'
import { companySettings } from '../src/db/schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import { bookedLines } from '../src/reports/load.ts'
import { seedExport } from './support/accounting.ts'
import { type ExpenseInput, seedCategory, seedManager, seedReport } from './support/expenses.ts'
import { untilWaiting } from './support/locks.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { eventsOf, expensesOf, linesOf, reportOf, reviewIn, seedReceipt } from './support/review.ts'
import { startTestServer } from './support/server.ts'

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

/** Every test has a company of its own. */
let acme: Awaited<ReturnType<typeof reviewIn>>
let send: (typeof acme)['alan']['send']

beforeEach(async () => {
  acme = await reviewIn(server, superDb)
  send = acme.alan.send
})

const refused = (status: number, code: string) => ({ status, body: { code } })

const seed = (state: Parameters<typeof seedReport>[3]['state'], ...expenses: ExpenseInput[]) =>
  seedReport(superDb, acme.id, acme.olga.id, { state, expenses: expenses.length > 0 ? expenses : [{}] })

const reverse = (reportId: string, id: string = randomUUID(), reason = 'Paid by the card of the company') =>
  send('POST', `/review/${reportId}/reverse`, { id, reason })

const HOTEL: ExpenseInput = {
  country: 'FR',
  currency: 'EUR',
  amount: 11_000,
  companyAmount: 10_300,
  rate: '0.93636',
  rateSource: 'ecb',
  tip: 500,
  merchant: 'Hôtel du Lac',
  lines: [{ vatRate: 0, gross: 11_000, vat: 0 }],
  taxes: [
    { label: 'TVA', rate: 1000, amount: 1_000 },
    { label: 'Taxe de séjour', rate: null, amount: 220 },
  ],
}

describe('a reversal', () => {
  test('brings every amount of a report to zero', async () => {
    const lunch = {
      lines: [
        { vatRate: 810, gross: 4_000, vat: 300 },
        { vatRate: 260, gross: 650, vat: 16, recoveryPercent: 50 },
      ],
    }
    const original = await seed('approved', HOTEL, lunch)
    await acme.complete(original.id)
    const before = await reportOf(superDb, original.id)
    const id = randomUUID()
    expect(await reverse(original.id, id)).toEqual({ status: 201, body: { reportId: id } })

    expect(await reportOf(superDb, original.id)).toEqual(before)
    const row = await reportOf(superDb, id)
    expect(row).toMatchObject({
      state: 'reviewed',
      ownerId: acme.olga.id,
      title: before.title,
      number: before.number + 1,
      reversesId: original.id,
      currency: 'CHF',
      total: -(before.total ?? 0),
      submittedAt: null,
      reviewedAt: expect.any(Date),
    })

    const [taken, back] = [await expensesOf(superDb, original.id), await expensesOf(superDb, id)]
    expect(back).toHaveLength(2)
    for (const [index, one] of taken.entries()) {
      const other = back[index]
      expect(other).toEqual({
        ...one,
        id: other?.id,
        reportId: id,
        kind: 'reversal',
        spentOn: todayIn('Europe/Zurich', new Date()),
        amount: -(one.amount ?? 0),
        companyAmount: -(one.companyAmount ?? 0),
        tip: null,
        merchantSha256: null,
        purchaseSha256: null,
        reversesId: one.id,
        lockedAt: expect.any(Date),
        createdAt: expect.any(Date),
        updatedAt: expect.any(Date),
      })
      const [lines, negatives] = [await linesOf(superDb, one.id), await linesOf(superDb, other?.id ?? '')]
      expect(negatives).toHaveLength(lines.length)
      for (const [position, line] of lines.entries()) {
        const negative = negatives[position]
        for (const column of ['gross', 'vat', 'bookedGross', 'bookedVat', 'bookedRecoverable'] as const) {
          expect((line[column] ?? Number.NaN) + (negative?.[column] ?? Number.NaN), column).toBe(0)
        }
        for (const column of ['vatRate', 'bookedPercent', 'bookedAccount', 'bookedVatAccount', 'account'] as const) {
          expect(negative?.[column], column).toBe(line[column])
        }
      }
    }
    const taxes = await superDb
      .select()
      .from(expenseTax)
      .where(eq(expenseTax.expenseId, back[0]?.id ?? ''))
      .orderBy(expenseTax.position)
    expect(taxes).toMatchObject([
      { label: 'TVA', rate: 1000, amount: -1_000 },
      { label: 'Taxe de séjour', rate: null, amount: -220 },
    ])
  })

  test('says why to the owner, and to whoever reads one report or the other', async () => {
    const original = await seed('reimbursed')
    const { body } = await reverse(original.id)
    const reason = 'Paid by the card of the company'
    const steps = await superDb.select().from(reportStep).where(eq(reportStep.companyId, acme.id))
    expect(steps.filter(({ action }) => action === 'reverse')).toMatchObject([
      { reportId: original.id, fromState: 'reimbursed', toState: 'reimbursed', actorId: acme.alan.id, reason },
      { reportId: body.reportId, round: 1, fromState: null, toState: 'reviewed', actorId: acme.alan.id, reason },
    ])
    expect(await superDb.select().from(notice).where(eq(notice.companyId, acme.id))).toMatchObject([
      {
        kind: 'report-reversed',
        userId: acme.olga.id,
        reportId: original.id,
        data: { action: 'reverse', round: '1', single: 'false', reversalId: body.reportId },
      },
    ])
    expect(await eventsOf(superDb, acme.id)).toEqual([
      { action: 'report.reverse', actorId: acme.alan.id, targetId: original.id, data: { reversalId: body.reportId } },
    ])
  })

  test('of an expense that was sent on its own is one of its own too', async () => {
    const { id } = await seedReport(superDb, acme.id, acme.olga.id, {
      state: 'exported',
      expenses: [{}],
      single: { title: 'Café du Port' },
    })
    const { body } = await reverse(id)
    expect(await reportOf(superDb, body.reportId)).toMatchObject({ title: 'Café du Port', single: true })
  })

  test.each([undefined, { title: 'Café du Port' }])(
    'is told of on the original (sent on its own: %o)',
    async (single) => {
      const marc = await acme.join('Marc', ['employee', 'manager'])
      await seedManager(superDb, acme.id, acme.olga.id, marc.id)
      const { id } = await seedReport(superDb, acme.id, acme.olga.id, {
        state: 'exported',
        expenses: [{}],
        ...(single && { single }),
      })
      const read = async (who: typeof marc, reportId = id) => (await who.send('GET', `/reports/${reportId}`)).body
      expect(await read(acme.olga)).toMatchObject({ single: single !== undefined, reversedBy: null })
      expect((await read(acme.alan)).actions).toContain('reverse')

      const { body } = await reverse(id)
      const at = (await reportOf(superDb, body.reportId)).createdAt.toISOString()
      const reversedBy = { id: body.reportId, reason: 'Paid by the card of the company', at }
      expect((await read(acme.olga)).reversedBy).toEqual(reversedBy)
      const seen = await read(acme.alan)
      expect(seen.reversedBy).toEqual(reversedBy)
      expect(seen.actions).not.toContain('reverse')
      expect(await read(acme.olga, body.reportId)).toMatchObject({ reversesId: id, reversedBy: null })
      // Whoever approved the original is told, and is not sent to a report that they may not open.
      expect((await read(marc)).reversedBy).toEqual({ ...reversedBy, id: null })
      expect(await read(marc, body.reportId)).toEqual({ code: 'NOT_FOUND' })
    },
  )

  test('keeps the receipts for longer', async () => {
    const { receiptId } = await seedReceipt(superDb, acme.id, acme.olga.id, { retainUntil: '2030-12-31' })
    const { id } = await seed('reviewed', { receiptId })
    await reverse(id)
    const [kept] = await superDb.select().from(receipt).where(eq(receipt.id, receiptId))
    expect(kept?.retainUntil).toBe(`${Number(todayIn('Europe/Zurich', new Date()).slice(0, 4)) + 10}-12-31`)
  })

  test('is made once', async () => {
    const [first, second] = [await seed('reviewed'), await seed('exported')]
    const id = randomUUID()
    expect(await reverse(first.id, id)).toEqual({ status: 201, body: { reportId: id } })
    // The same request again, whatever the case of its ids.
    expect(await reverse(first.id.toUpperCase(), id.toUpperCase())).toEqual({ status: 200, body: { reportId: id } })
    expect(await reverse(first.id)).toEqual(refused(409, 'ALREADY_REVERSED'))
    expect(await reverse(first.id, id, 'Another reason')).toEqual(refused(409, 'ID_ALREADY_USED'))
    expect(await reverse(second.id, id)).toEqual(refused(409, 'ID_ALREADY_USED'))
    expect(await reverse(second.id, second.id)).toEqual(refused(409, 'ID_ALREADY_USED'))
    expect(await superDb.$count(report, and(eq(report.companyId, acme.id), eq(report.state, 'reviewed')))).toBe(2)
    expect(await eventsOf(superDb, acme.id)).toHaveLength(1)
  })

  test('is told beside the report that it took back, also where the filter leaves the reversal out', async () => {
    const [taken, other] = [await seed('exported'), await seed('exported')]
    expect((await reverse(taken.id)).status).toBe(201)
    const { body } = await send('GET', '/review?state=exported')
    const reversed = body.expenses.map(({ report }: { report: { id: string; reversed: boolean } }) => [
      report.id,
      report.reversed,
    ])
    expect(new Map(reversed)).toEqual(
      new Map([
        [taken.id, true],
        [other.id, false],
      ]),
    )
  })

  test('cannot be reversed', async () => {
    const original = await seed('reviewed')
    const { body } = await reverse(original.id)
    expect(await reverse(body.reportId)).toEqual(refused(409, 'IS_A_REVERSAL'))
  })

  test('is of a report that was reviewed, and needs a reason', async () => {
    for (const state of ['submitted', 'approved'] as const) {
      expect(await reverse((await seed(state)).id), state).toEqual(refused(409, 'NOT_REVIEWED'))
    }
    const strangers = await reviewIn(server, superDb)
    const theirs = await seedReport(superDb, strangers.id, strangers.olga.id, { state: 'reviewed', expenses: [{}] })
    for (const id of [(await seed('draft')).id, theirs.id, randomUUID()]) {
      expect(await reverse(id)).toEqual(refused(404, 'NOT_FOUND'))
    }
    const { id } = await seed('reviewed')
    expect(await reverse(id, randomUUID(), ' ')).toEqual(refused(422, 'REASON_REQUIRED'))
    expect(await reverse(id, randomUUID(), 'a\u0007b')).toEqual(refused(400, 'INVALID_REQUEST'))
    expect(await acme.olga.send('POST', `/review/${id}/reverse`, { id: randomUUID(), reason: 'x' })).toEqual(
      refused(403, 'FORBIDDEN'),
    )
  })

  test('is made once by two accountants at the same moment', async () => {
    const { id } = await seed('reviewed')
    const sent: ReturnType<typeof reverse>[] = []
    await superDb.transaction(async (tx) => {
      await tx.select().from(report).where(eq(report.id, id)).for('update')
      sent.push(reverse(id), reverse(id))
      await untilWaiting(superDb, 2)
    })
    const answers = await Promise.all(sent)
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409])
    expect(answers.find(({ status }) => status === 409)).toEqual(refused(409, 'ALREADY_REVERSED'))
  })

  test('takes back what was booked, whatever the category became since', async () => {
    const categoryId = await seedCategory(superDb, acme.id)
    const { id } = await seed('approved', { categoryId })
    await acme.complete(id)
    const later = { account: '9999', accountName: 'Other', vatAccount: '1999', vatAccountName: 'Other VAT' }
    await superDb
      .update(category)
      .set({ ...later, vatRecoveryPercent: 0 })
      .where(eq(category.id, categoryId))
    await seedExport(superDb, acme.id, [id])
    const { body } = await reverse(id)

    const booked = await withCompany(server.deps.db, acme.id, (tx) => bookedLines(tx, [id, body.reportId]))
    const accounts = {
      vatRate: 810,
      account: '5820',
      accountName: 'Travel and meals',
      vatAccount: '1171',
      vatAccountName: 'Recoverable VAT',
    }
    expect(booked.map(({ lines }) => lines)).toEqual([
      [{ ...accounts, gross: 4_650, vat: 348, recoverable: 348 }],
      [{ ...accounts, gross: -4_650, vat: -348, recoverable: -348 }],
    ])
  })
})

describe('the taxes paid abroad', () => {
  const taxes = async (query = '') => (await send('GET', `/review/foreign-taxes${query}`)).body.taxes
  const inFrance = { country: 'FR', currency: 'EUR', currencyDigits: 2, label: 'TVA', rate: 1000 }

  test('are added up by country, currency, label and rate, over a period', async () => {
    const hotel = { ...HOTEL, taxes: [{ label: 'TVA', rate: 1000, amount: 1_000 }] }
    await seed(
      'reviewed',
      { ...hotel, spentOn: '2026-09-30' },
      { ...hotel, spentOn: '2026-10-01' },
      {
        ...hotel,
        spentOn: '2026-10-02',
        taxes: [
          { label: 'TVA', rate: 1000, amount: 300 },
          { label: 'TVA', rate: 1000, amount: 200 },
          { label: 'TVA', rate: 2000, amount: 50 },
        ],
      },
    )
    await seed('exported', {
      ...hotel,
      spentOn: '2026-10-05',
      country: 'JP',
      currency: 'JPY',
      currencyDigits: 0,
      taxes: [{ label: '消費税', rate: null, amount: 909 }],
    })
    // Neither can still go back to its owner, nor is anything known of its taxes for sure.
    await seed('approved', hotel)
    await seed('submitted', hotel)

    const fourth = '?from=2026-10-01&to=2026-12-31'
    expect(await taxes(fourth)).toEqual([
      { ...inFrance, amount: 1_500, expenses: 2, inUnion: false },
      { ...inFrance, rate: 2000, amount: 50, expenses: 1, inUnion: false },
      {
        country: 'JP',
        currency: 'JPY',
        currencyDigits: 0,
        label: '消費税',
        rate: null,
        amount: 909,
        expenses: 1,
        inUnion: false,
      },
    ])
    expect(await taxes('?to=2026-09-30')).toEqual([{ ...inFrance, amount: 1_000, expenses: 1, inUnion: false }])
    expect((await taxes()).map(({ amount }: { amount: number }) => amount)).toEqual([2_500, 50, 909])

    // The procedure is between member states: a Swiss company is not in one, and Japan is none.
    await superDb.update(companySettings).set({ country: 'DE' }).where(eq(companySettings.companyId, acme.id))
    expect((await taxes(fourth)).map(({ inUnion }: { inUnion: boolean }) => inUnion)).toEqual([true, true, false])
  })

  test('go down by what a reversal took back, on the day of the reversal', async () => {
    const hotel = { ...HOTEL, spentOn: '2020-01-15', taxes: [{ label: 'TVA', rate: 1000, amount: 1_000 }] }
    const { id } = await seed('reviewed', hotel)
    await reverse(id)
    expect(await taxes('?to=2020-12-31')).toEqual([{ ...inFrance, amount: 1_000, expenses: 1, inUnion: false }])
    expect(await taxes('?from=2020-12-31')).toEqual([{ ...inFrance, amount: -1_000, expenses: 1, inUnion: false }])
    expect(await taxes()).toMatchObject([{ amount: 0, expenses: 2 }])
  })

  test('are of a period that ends after it starts, for accountants', async () => {
    const url = '/review/foreign-taxes'
    expect(await send('GET', `${url}?from=2026-12-02&to=2026-12-01`)).toEqual(refused(400, 'INVALID_REQUEST'))
    expect(await acme.olga.send('GET', url)).toEqual(refused(403, 'FORBIDDEN'))
    expect(await superDb.$count(expense, eq(expense.companyId, acme.id))).toBe(0)
  })
})
