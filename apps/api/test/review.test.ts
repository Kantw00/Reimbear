import { randomUUID } from 'node:crypto'
import { todayIn } from '@reimbear/core'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { membership } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import {
  accountingSettings,
  category,
  expense,
  expenseChange,
  expenseLine,
  notice,
  project,
  receipt,
  report,
  ruleFinding,
} from '../src/db/expense-schema.ts'
import { type ExpenseInput, seedCategory, seedExpense, seedReport } from './support/expenses.ts'
import { untilWaiting } from './support/locks.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { eventsOf, linesOf, reportOf, reviewIn, seedReceipt } from './support/review.ts'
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
const unknown = randomUUID()

const seed = (state: Parameters<typeof seedReport>[3]['state'], ...expenses: ExpenseInput[]) =>
  seedReport(superDb, acme.id, acme.olga.id, { state, expenses: expenses.length > 0 ? expenses : [{}] })

/** An approved report of one expense, with the ids of both. */
async function approved(input: ExpenseInput = {}) {
  const { id, expenseIds, approverIds } = await seed('approved', input)
  return { id, expenseId: expenseIds[0] ?? '', approverIds }
}

const booked = async (expenseId: string) =>
  (await linesOf(superDb, expenseId)).map((line) => ({
    gross: line.bookedGross,
    vat: line.bookedVat,
    recoverable: line.bookedRecoverable,
    percent: line.bookedPercent,
    account: line.bookedAccount,
    vatAccount: line.bookedVatAccount,
  }))

const done = (...ids: string[]) => ({
  status: 200,
  body: { results: ids.map((id) => ({ id, code: null, lines: [] })) },
})

describe('to complete the review', () => {
  test('books an expense in euros in francs, to the unit', async () => {
    // EUR 100.00 cost CHF 93.47. The lines give 31.15, 31.15 and 31.16: the largest takes the centime that is missing.
    const { id, expenseId } = await approved({
      currency: 'EUR',
      amount: 10_000,
      companyAmount: 9_347,
      lines: [
        { vatRate: 810, gross: 3_333, vat: 250 },
        { vatRate: 810, gross: 3_333, vat: 250, recoveryPercent: 50 },
        { vatRate: 260, gross: 3_334, vat: 84 },
      ],
    })
    expect(await acme.complete(id)).toEqual(done(id))
    const accounts = { account: '5820', vatAccount: '1171' }
    expect(await booked(expenseId)).toEqual([
      { gross: 3_115, vat: 234, recoverable: 234, percent: 100, ...accounts },
      { gross: 3_115, vat: 234, recoverable: 117, percent: 50, ...accounts },
      { gross: 3_117, vat: 79, recoverable: 79, percent: 100, ...accounts },
    ])
    expect(await reportOf(superDb, id)).toMatchObject({ state: 'reviewed', version: 2 })
  })

  test('books the VAT of a hotel in France into the expense', async () => {
    const { id, expenseId } = await approved({
      country: 'FR',
      currency: 'EUR',
      amount: 11_000,
      companyAmount: 10_300,
      // Not even the accountant recovers it here: it is asked back from France.
      lines: [{ vatRate: 0, gross: 11_000, vat: 0, recoveryPercent: 100 }],
      taxes: [{ label: 'TVA', rate: 1000, amount: 1_000 }],
    })
    expect(await acme.complete(id)).toEqual(done(id))
    expect(await booked(expenseId)).toEqual([
      { gross: 10_300, vat: 0, recoverable: 0, percent: 0, account: '5820', vatAccount: null },
    ])
  })

  test('recovers what the category says, and nothing in a company without a VAT number', async () => {
    const categoryId = await seedCategory(superDb, acme.id, { vatRecoveryPercent: 50 })
    const first = await approved({ categoryId })
    const second = await approved({ lines: [{ recoveryPercent: 100 }] })
    await acme.complete(first.id)
    expect(await booked(first.expenseId)).toMatchObject([{ vat: 348, recoverable: 174, percent: 50 }])
    await send('GET', '/review')
    await superDb
      .update(accountingSettings)
      .set({ vatRegistered: false })
      .where(eq(accountingSettings.companyId, acme.id))
    await acme.complete(second.id)
    expect(await booked(second.expenseId)).toMatchObject([
      { vat: 348, recoverable: 0, percent: 0, account: '5820', vatAccount: null },
    ])
  })

  test.each([
    ['ACCOUNT_MISSING', { account: null }],
    ['ACCOUNT_MISSING', { accountName: null }],
    ['ACCOUNT_MISSING', { account: ' ', vatAccount: null }],
    ['VAT_ACCOUNT_MISSING', { vatAccount: null }],
    ['VAT_ACCOUNT_MISSING', { vatAccountName: null }],
  ] as const)('stops with %s when the category has %j', async (code, input) => {
    const categoryId = await seedCategory(superDb, acme.id, input)
    const { id, expenseIds } = await seed('approved', {}, { categoryId })
    const other = await approved()
    const problems = code === 'ACCOUNT_MISSING' && 'vatAccount' in input ? [code, 'VAT_ACCOUNT_MISSING'] : [code]
    expect(await acme.complete(id, other.id)).toEqual({
      status: 200,
      body: {
        results: [
          { id, code, lines: [{ expenseId: expenseIds[1], position: 1, problems }] },
          { id: other.id, code: null, lines: [] },
        ],
      },
    })
    expect(await reportOf(superDb, id)).toMatchObject({ state: 'approved', version: 1 })
    expect(await booked(expenseIds[0] ?? '')).toMatchObject([{ gross: null, account: null }])
  })

  test('needs no VAT account where no VAT is recovered', async () => {
    const accounts = { vatAccount: null, vatAccountName: null }
    const nothing = await seedCategory(superDb, acme.id, { ...accounts, vatRecoveryPercent: 0 })
    const { id } = await seed(
      'approved',
      { categoryId: nothing },
      { categoryId: await seedCategory(superDb, acme.id, accounts), lines: [{ vatRate: 0, vat: 0 }] },
    )
    expect(await acme.complete(id)).toEqual(done(id))
  })

  test('takes the name of the account of a line from the category that has it', async () => {
    await seedCategory(superDb, acme.id, {
      account: '6640',
      accountName: 'Gifts',
      vatAccount: '1172',
      vatAccountName: 'VAT on gifts',
    })
    const { id, expenseId } = await approved({ lines: [{ account: '6640', vatAccount: '1172' }] })
    const other = await approved({ lines: [{ account: '9999' }] })
    expect((await acme.complete(id, other.id)).body.results.map((each: { code: string }) => each.code)).toEqual([
      null,
      'ACCOUNT_MISSING',
    ])
    expect(await linesOf(superDb, expenseId)).toMatchObject([
      {
        bookedAccount: '6640',
        bookedAccountName: 'Gifts',
        bookedVatAccount: '1172',
        bookedVatAccountName: 'VAT on gifts',
      },
    ])
  })

  test('refuses in France an account that a FEC could not name', async () => {
    const paris = await reviewIn(server, superDb, 'FR')
    const seedWith = async (accounts: Parameters<typeof seedCategory>[2], line = {}) => {
      const french = { account: '625700', vatAccount: '445660', ...accounts }
      const categoryId = await seedCategory(superDb, paris.id, french)
      const purchase = { country: 'FR', currency: 'EUR', categoryId, lines: [line] }
      return seedReport(superDb, paris.id, paris.olga.id, { state: 'approved', expenses: [purchase] })
    }
    const reports = [
      await seedWith({}),
      await seedWith({ account: 'MEALS' }),
      await seedWith({ vatAccount: '44' }),
      // An account that is not used does no harm.
      await seedWith({ vatAccount: '44' }, { vatRate: 0, vat: 0 }),
    ]
    const { body } = await paris.complete(...reports.map(({ id }) => id))
    const problem = (index: number) => [
      { expenseId: reports[index]?.expenseIds[0], position: 1, problems: ['ACCOUNT_INVALID'] },
    ]
    expect(body.results).toEqual([
      { id: reports[0]?.id, code: null, lines: [] },
      { id: reports[1]?.id, code: 'ACCOUNT_INVALID', lines: problem(1) },
      { id: reports[2]?.id, code: 'ACCOUNT_INVALID', lines: problem(2) },
      { id: reports[3]?.id, code: null, lines: [] },
    ])
  })

  test('answers for each report by itself, and tells nothing of one that it cannot review', async () => {
    const [good, changed] = [await approved(), await approved()]
    const others: string[] = []
    for (const state of ['draft', 'submitted', 'reviewed'] as const) others.push((await seed(state)).id)
    const strangers = await reviewIn(server, superDb)
    others.push((await seedReport(superDb, strangers.id, strangers.olga.id, { state: 'approved', expenses: [{}] })).id)
    others.push(unknown)
    const { status, body } = await send('POST', '/review/complete', {
      reports: [
        { id: changed.id, version: 7 },
        { id: good.id, version: 1 },
        // A version that is wrong as well changes nothing to the answer.
        ...others.map((id) => ({ id, version: 9 })),
      ],
    })
    expect(status).toBe(200)
    expect(body.results).toEqual([
      { id: changed.id, code: 'CHANGED_MEANWHILE', lines: [] },
      { id: good.id, code: null, lines: [] },
      ...others.map((id) => ({ id, code: 'REPORT_NOT_APPROVED', lines: [] })),
    ])
  })

  test('keeps the receipts for longer, and never for less time', async () => {
    const [short, long] = [
      await seedReceipt(superDb, acme.id, acme.olga.id, { retainUntil: '2030-12-31' }),
      await seedReceipt(superDb, acme.id, acme.olga.id, { retainUntil: '2099-12-31' }),
    ]
    const { id } = await seed('approved', { receiptId: short.receiptId }, { receiptId: long.receiptId })
    expect(await acme.complete(id)).toEqual(done(id))
    const until = async ({ receiptId }: { receiptId: string }) =>
      (await superDb.select().from(receipt).where(eq(receipt.id, receiptId)))[0]?.retainUntil
    // Ten years in Switzerland, from the end of this one.
    expect(await until(short)).toBe(`${Number(todayIn('Europe/Zurich', new Date()).slice(0, 4)) + 10}-12-31`)
    expect(await until(long)).toBe('2099-12-31')
  })

  test('lets an accountant review their own report once someone else approved it, and says so', async () => {
    const own = await seedReport(superDb, acme.id, acme.alan.id, { state: 'approved', expenses: [{}] })
    const other = await approved()
    expect(await acme.complete(own.id, other.id)).toEqual(done(own.id, other.id))
    const reviews = (await eventsOf(superDb, acme.id)).filter(({ action }) => action === 'report.review')
    expect(reviews.map(({ targetId, data }) => [targetId, 'own' in data && data.own])).toEqual([
      [own.id, true],
      [other.id, false],
    ])
  })

  test('is for accountants alone', async () => {
    const { id } = await approved()
    const admin = await acme.join('Adam', ['admin', 'manager'])
    for (const { send } of [acme.olga, admin]) {
      expect(await send('POST', '/review/complete', { reports: [{ id, version: 1 }] })).toEqual(
        refused(403, 'FORBIDDEN'),
      )
    }
  })
})

describe('to return a report', () => {
  test('needs a reason, and tells the owner and whoever approved', async () => {
    const { id, approverIds } = await approved()
    const back = (body: object) => send('POST', `/review/${id}/return`, { version: 1, ...body })
    expect(await back({ reason: '  ' })).toEqual(refused(422, 'REASON_REQUIRED'))
    expect(await back({ reason: 'x\u202Ey' })).toEqual(refused(400, 'INVALID_REQUEST'))
    expect(await back({ reason: 'Wrong year', version: 2 })).toEqual(refused(409, 'CHANGED_MEANWHILE'))
    expect(await back({ reason: 'Wrong year' })).toEqual({ status: 200, body: { state: 'draft', version: 2 } })
    expect(await reportOf(superDb, id)).toMatchObject({ state: 'draft', round: 2 })
    const told = await superDb.select().from(notice).where(eq(notice.companyId, acme.id))
    expect(told.map(({ kind, userId }) => [kind, userId]).sort()).toEqual(
      [
        ['report-returned', acme.olga.id],
        ['report-returned', approverIds[0]],
      ].sort(),
    )
    expect(await back({ reason: 'Again' })).toEqual(refused(409, 'REPORT_NOT_APPROVED'))
  })

  test('says nothing of a draft that was never sent', async () => {
    const { id } = await seed('draft')
    for (const hidden of [id, unknown]) {
      expect(await send('POST', `/review/${hidden}/return`, { version: 1, reason: 'x' })).toEqual(
        refused(404, 'NOT_FOUND'),
      )
    }
  })
})

describe('a correction', () => {
  test('changes how an expense is booked, and keeps what was there before', async () => {
    const { id, expenseId } = await approved()
    const categoryId = await seedCategory(superDb, acme.id, { account: '6640', accountName: 'Gifts' })
    const [before] = await superDb.select().from(expense).where(eq(expense.id, expenseId))
    const projectId = randomUUID()
    await superDb.insert(project).values({ id: projectId, companyId: acme.id, name: 'Fair' })
    const lines = [
      { vatRate: 260, gross: 4_000 },
      { vatRate: 810, gross: 650, vat: 50, account: '5820', vatAccount: null, recoveryPercent: 50 },
    ]
    const correction = { version: 1, categoryId, projectId, lines }
    const answer = await send('PATCH', `/review/expenses/${expenseId}`, correction)
    expect(answer).toMatchObject({
      status: 200,
      body: {
        id: expenseId,
        version: 2,
        amount: 4_650,
        report: { id, version: 2, state: 'approved', expenses: 1, amount: 4_650 },
        category: { id: categoryId },
        project: { id: projectId, name: 'Fair' },
        // 2.6% of 40.00 is 1.01 (4000 × 260 / 10260).
        lines: [
          { vatRate: 260, gross: 4_000, vat: 101, booked: { account: '6640', recoverable: 101 }, problems: [] },
          { vatRate: 810, gross: 650, vat: 50, booked: { account: '5820', recoverable: 25, percent: 50 } },
        ],
      },
    })

    const byCategory = { account: null, vatAccount: null, recoveryPercent: null }
    const [change] = await superDb.select().from(expenseChange).where(eq(expenseChange.expenseId, expenseId))
    expect(change).toMatchObject({ round: 1, actorId: acme.alan.id })
    expect(change?.before).toEqual({
      categoryId: before?.categoryId,
      projectId: null,
      lines: [{ vatRate: 810, gross: 4_650, vat: 348, ...byCategory }],
    })
    expect(change?.after).toEqual({
      categoryId,
      projectId,
      lines: [
        { vatRate: 260, gross: 4_000, vat: 101, ...byCategory },
        { vatRate: 810, gross: 650, vat: 50, account: '5820', vatAccount: null, recoveryPercent: 50 },
      ],
    })
    const [event] = await eventsOf(superDb, acme.id)
    expect(event).toMatchObject({ action: 'report.correct', actorId: acme.alan.id, targetId: id })
    expect(event?.data).toEqual({ expenseId, changeId: change?.id, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) })

    // Whoever saw the report before does not review what they have not seen.
    const late = await send('POST', '/review/complete', { reports: [{ id, version: 1 }] })
    expect(late.body.results).toEqual([{ id, code: 'CHANGED_MEANWHILE', lines: [] }])
    expect(await acme.complete(id)).toEqual(done(id))
  })

  test('is told to the person once, and read in the report with what was there before', async () => {
    const { id, expenseIds } = await seed('approved', {}, {})
    const [lunch = '', dinner = ''] = expenseIds
    const categoryOf = async (id: string) =>
      (await superDb.select().from(expense).where(eq(expense.id, id)))[0]?.categoryId
    const [ofLunch, ofDinner] = [await categoryOf(lunch), await categoryOf(dinner)]
    const categoryId = await seedCategory(superDb, acme.id, { account: '6640', accountName: 'Gifts' })
    const correct = async (expenseId: string, version: number, body: object) =>
      expect((await send('PATCH', `/review/expenses/${expenseId}`, { version, ...body })).status).toBe(200)
    await correct(lunch, 1, { categoryId: await seedCategory(superDb, acme.id) })
    await correct(lunch, 2, { categoryId })
    await correct(lunch, 3, { lines: [{ vatRate: 260, gross: 4_650 }] })
    // The account is a matter of accounting, and what was put back is no change.
    await correct(dinner, 1, { lines: [{ vatRate: 810, gross: 4_650, account: '5820' }] })
    await correct(dinner, 2, { categoryId })
    await correct(dinner, 3, { categoryId: ofDinner })

    const told = () =>
      superDb
        .select({ userId: notice.userId, kind: notice.kind, reportId: notice.reportId, data: notice.data })
        .from(notice)
        .where(and(eq(notice.companyId, acme.id), eq(notice.userId, acme.olga.id)))
    expect(await told()).toEqual([])
    expect(await acme.complete(id)).toEqual(done(id))
    expect(await told()).toEqual([
      { userId: acme.olga.id, kind: 'report-corrected', reportId: id, data: { single: 'false' } },
    ])

    const { body } = await acme.olga.send('GET', `/reports/${id}`)
    const correctedOf = (expenseId: string) =>
      body.expenses.find((each: { id: string }) => each.id === expenseId)?.corrected
    const by = { userId: acme.alan.id, name: 'Alan' }
    expect(correctedOf(lunch)).toEqual({
      categoryId: { from: ofLunch, to: categoryId, by, at: expect.any(String) },
      lines: {
        from: [{ vatRate: 810, gross: 4_650, vat: 348 }],
        // 2.6% of 46.50 is 1.18 (4650 × 260 / 10260).
        to: [{ vatRate: 260, gross: 4_650, vat: 118 }],
        by,
        at: expect.any(String),
      },
    })
    expect(correctedOf(dinner)).toBeUndefined()
  })

  test('of which nothing stays that the person can see is not told', async () => {
    const { id, expenseId } = await approved()
    // In two lines for two accounts, at the rate that it had: 3.48 is 2.62 and 0.86.
    const lines = [
      { vatRate: 810, gross: 3_500, vat: 262, account: '5820' },
      { vatRate: 810, gross: 1_150, vat: 86 },
    ]
    expect((await send('PATCH', `/review/expenses/${expenseId}`, { version: 1, lines })).status).toBe(200)
    expect(await acme.complete(id)).toEqual(done(id))
    expect(await superDb.$count(notice, eq(notice.companyId, acme.id))).toBe(0)
  })

  test('that changes nothing leaves no trace', async () => {
    const { id, expenseId } = await approved()
    const lines = [{ vatRate: 810, gross: 4_650, vat: 348 }]
    expect(await send('PATCH', `/review/expenses/${expenseId}`, { version: 1, lines })).toMatchObject({
      status: 200,
      body: { version: 1, report: { version: 1 } },
    })
    expect(await reportOf(superDb, id)).toMatchObject({ version: 1 })
    expect(await eventsOf(superDb, acme.id)).toEqual([])
  })

  test('never changes the amount, nor what does not belong to it', async () => {
    const { expenseId } = await approved()
    const abroad = await approved({ country: 'FR', currency: 'EUR', lines: [{ vatRate: 0, vat: 0 }] })
    const strangers = await reviewIn(server, superDb)
    const theirs = await seedCategory(superDb, strangers.id)
    const old = await seedCategory(superDb, acme.id, { archivedAt: new Date() })
    const correct = (body: object, id = expenseId) => send('PATCH', `/review/expenses/${id}`, { version: 1, ...body })
    const line = { vatRate: 810, gross: 4_650 }
    const cases: [object, number, string][] = [
      [{ lines: [{ ...line, gross: 4_649 }] }, 422, 'LINES_DO_NOT_ADD_UP'],
      [{ lines: [] }, 400, 'INVALID_REQUEST'],
      [{ lines: [{ ...line, vat: 4_651 }] }, 400, 'INVALID_REQUEST'],
      [{ lines: [{ ...line, vat: -348 }] }, 400, 'INVALID_REQUEST'],
      [{ lines: [{ vatRate: 0, gross: 4_650, vat: 1 }] }, 400, 'INVALID_REQUEST'],
      [{ lines: [{ ...line, account: 'a\nb' }] }, 400, 'INVALID_REQUEST'],
      [{ amount: 1 }, 400, 'INVALID_REQUEST'],
      [{}, 400, 'INVALID_REQUEST'],
      [{ categoryId: null }, 400, 'INVALID_REQUEST'],
      [{ categoryId: unknown }, 422, 'UNKNOWN_CATEGORY'],
      [{ categoryId: theirs }, 422, 'UNKNOWN_CATEGORY'],
      [{ categoryId: old }, 422, 'UNKNOWN_CATEGORY'],
      [{ projectId: unknown }, 422, 'UNKNOWN_PROJECT'],
      [{ projectId: null, version: 2 }, 409, 'CHANGED_MEANWHILE'],
    ]
    for (const [body, status, code] of cases) {
      expect(await correct(body), JSON.stringify(body)).toEqual(refused(status, code))
    }
    // The tax of another country is never VAT here.
    expect(await correct({ lines: [line] }, abroad.expenseId)).toEqual(refused(422, 'TAXES_IN_WRONG_PLACE'))
    expect(await superDb.$count(expenseChange, eq(expenseChange.companyId, acme.id))).toBe(0)
  })

  test('is for an approved report', async () => {
    const correct = (id: string) => send('PATCH', `/review/expenses/${id}`, { version: 1, projectId: null })
    for (const state of ['submitted', 'reviewed', 'exported'] as const) {
      const { expenseIds } = await seed(state)
      expect(await correct(expenseIds[0] ?? ''), state).toEqual(refused(409, 'REPORT_NOT_APPROVED'))
    }
    const { expenseIds } = await seed('draft')
    for (const id of [expenseIds[0] ?? '', unknown]) expect(await correct(id)).toEqual(refused(404, 'NOT_FOUND'))

    // Of a report that came back, the accountant knows what was sent, and not what its owner adds.
    const { id, expenseId } = await approved()
    await send('POST', `/review/${id}/return`, { version: 1, reason: 'Wrong year' })
    const added = await seedExpense(superDb, acme.id, acme.olga.id, { reportId: id })
    expect(await correct(expenseId)).toEqual(refused(409, 'REPORT_NOT_APPROVED'))
    expect(await correct(added)).toEqual(refused(404, 'NOT_FOUND'))
  })
})

describe('at the same moment', () => {
  /** Sends requests that all wait for the report, in this order, then lets them go. */
  async function together<T>(reportId: string, ...requests: (() => Promise<T>)[]): Promise<T[]> {
    const sent: Promise<T>[] = []
    await superDb.transaction(async (tx) => {
      await tx.select().from(report).where(eq(report.id, reportId)).for('update')
      for (const request of requests) {
        sent.push(request())
        await untilWaiting(superDb, sent.length)
      }
    })
    return Promise.all(sent)
  }

  test('a correction and a review: whichever comes second is refused', async () => {
    const correct = (expenseId: string) => () =>
      send('PATCH', `/review/expenses/${expenseId}`, { version: 1, lines: [{ vatRate: 0, gross: 4_650 }] })
    const complete = (id: string) => () => send('POST', '/review/complete', { reports: [{ id, version: 1 }] })

    const one = await approved()
    const [corrected, late] = await together(one.id, correct(one.expenseId), complete(one.id))
    expect(corrected?.status).toBe(200)
    expect(late?.body.results).toEqual([{ id: one.id, code: 'CHANGED_MEANWHILE', lines: [] }])

    const two = await approved()
    const [completed, refusal] = await together(two.id, complete(two.id), correct(two.expenseId))
    expect(completed).toEqual(done(two.id))
    expect(refusal).toEqual(refused(409, 'REPORT_NOT_APPROVED'))
    expect(await booked(two.expenseId)).toMatchObject([{ vat: 348 }])
  })

  test('a review and a return: one wins', async () => {
    const back = (id: string) => () => send('POST', `/review/${id}/return`, { version: 1, reason: 'Wrong year' })
    const complete = (id: string) => () => send('POST', '/review/complete', { reports: [{ id, version: 1 }] })
    const [one, two] = [await approved(), await approved()]
    const first = await together(one.id, back(one.id), complete(one.id))
    expect(first[0]?.status).toBe(200)
    expect(first[1]?.body.results).toEqual([{ id: one.id, code: 'REPORT_NOT_APPROVED', lines: [] }])
    expect(await booked(one.expenseId)).toMatchObject([{ gross: null }])
    const second = await together(two.id, complete(two.id), back(two.id))
    expect(second).toEqual([done(two.id), refused(409, 'REPORT_NOT_APPROVED')])
  })

  test('a list and a return: the draft is not shown', async () => {
    const [back, stays] = [await approved(), await approved()]
    let sent: ReturnType<typeof send> | undefined
    await superDb.transaction(async (tx) => {
      await tx
        .update(report)
        .set({ state: 'draft', round: 2, submittedAt: null, approvedAt: null })
        .where(eq(report.id, back.id))
      sent = send('GET', '/review')
      await untilWaiting(superDb, 1)
    })
    const answer = await sent
    expect(answer?.body.expenses.map((each: { id: string }) => each.id)).toEqual([stays.expenseId])
  })

  test('an accountant who loses the role changes nothing more', async () => {
    const { id, expenseId } = await approved()
    const sent: Promise<unknown>[] = []
    await superDb.transaction(async (tx) => {
      await tx.select().from(report).where(eq(report.id, id)).for('update')
      sent.push(send('PATCH', `/review/expenses/${expenseId}`, { version: 1, lines: [{ vatRate: 0, gross: 4_650 }] }))
      sent.push(send('POST', '/review/complete', { reports: [{ id, version: 1 }] }))
      await untilWaiting(superDb, 2)
      await tx
        .update(membership)
        .set({ roles: ['employee'] })
        .where(and(eq(membership.companyId, acme.id), eq(membership.userId, acme.alan.id)))
    })
    expect(await Promise.all(sent)).toEqual([refused(403, 'FORBIDDEN'), refused(403, 'FORBIDDEN')])
    expect(await reportOf(superDb, id)).toMatchObject({ state: 'approved', version: 1 })
  })
})

describe('the table', () => {
  test('shows each expense with its findings, its doubts and how it would be booked', async () => {
    const certain = (value: unknown) => ({ value, certain: true })
    const fields = {
      merchant: certain('Café du Port'),
      merchantLatin: null,
      total: { value: 4_650, certain: false },
      tip: { value: null, certain: false },
    }
    const read = await seedReceipt(superDb, acme.id, acme.olga.id, { fields })
    const categoryId = await seedCategory(superDb, acme.id, { name: 'Lunch', vatAccount: null })
    const { id, number, expenseIds } = await seed('approved', { ...read, categoryId })
    const detail = { fields: [{ field: 'amount', read: null, sent: '46.50' }] }
    await superDb.insert(ruleFinding).values([
      { companyId: acme.id, expenseId: expenseIds[0] ?? '', round: 1, kind: 'duplicate', level: 'warn' },
      { companyId: acme.id, expenseId: expenseIds[0] ?? '', round: 1, kind: 'typed-by-hand', level: 'warn', detail },
      { companyId: acme.id, expenseId: expenseIds[0] ?? '', round: 2, kind: 'max-delay', level: 'warn' },
    ])
    const { status, body } = await send('GET', '/review')
    expect(status).toBe(200)
    expect(body).toEqual({
      expenses: [
        {
          report: {
            id,
            number,
            title: `Report ${number}`,
            single: false,
            state: 'approved',
            version: 1,
            reversesId: null,
            reversed: false,
            submittedAt: expect.any(String),
            expenses: 1,
            amount: 4_650,
          },
          owner: { userId: acme.olga.id, name: 'Olga' },
          id: expenseIds[0],
          version: 1,
          kind: 'purchase',
          spentOn: '2026-12-01',
          merchant: 'Café du Port',
          merchantLatin: null,
          note: null,
          trip: null,
          country: 'CH',
          currency: 'CHF',
          currencyDigits: 2,
          amount: 4_650,
          companyAmount: 4_650,
          rate: '1',
          rateSource: 'same',
          rateDay: null,
          receiptId: read.receiptId,
          category: { id: categoryId, name: 'Lunch' },
          policy: null,
          project: null,
          taxes: [],
          findings: [
            { kind: 'duplicate', level: 'warn', rule: null, otherExpenseId: null, explanation: null },
            { kind: 'typed-by-hand', level: 'warn', rule: null, detail, otherExpenseId: null, explanation: null },
          ],
          doubts: ['total', 'tip'],
          lines: [
            {
              position: 1,
              vatRate: 810,
              gross: 4_650,
              vat: 348,
              account: null,
              vatAccount: null,
              recoveryPercent: null,
              booked: {
                gross: 4_650,
                vat: 348,
                recoverable: 348,
                percent: 100,
                account: '5820',
                accountName: 'Travel and meals',
                vatAccount: null,
                vatAccountName: null,
              },
              problems: ['VAT_ACCOUNT_MISSING'],
            },
          ],
        },
      ],
      totals: { expenses: 1, amount: 4_650, currency: 'CHF' },
      next: null,
    })
  })

  test('names the other expense of a duplicate only once it was sent', async () => {
    const { expenseId } = await approved()
    const [sent, draft] = [await seed('submitted'), await seed('draft')]
    for (const other of [sent, draft]) {
      await superDb.insert(ruleFinding).values({
        companyId: acme.id,
        expenseId,
        round: 1,
        kind: 'duplicate',
        level: 'warn',
        otherExpenseId: other.expenseIds[0] ?? '',
      })
    }
    const { body } = await send('GET', '/review?state=approved')
    const named = body.expenses[0].findings.map((each: { otherExpenseId: string | null }) => each.otherExpenseId)
    expect(new Set(named)).toEqual(new Set([sent.expenseIds[0], null]))
  })

  test('keeps what was booked, whatever the category says since', async () => {
    const { id, expenseId } = await approved()
    await acme.complete(id)
    await superDb
      .update(category)
      .set({ account: '9999', vatRecoveryPercent: 0 })
      .where(eq(category.companyId, acme.id))
    const { body } = await send('GET', '/review?state=reviewed')
    expect(body.expenses).toMatchObject([
      { id: expenseId, lines: [{ booked: { account: '5820', recoverable: 348 }, problems: [] }] },
    ])
  })

  test('is searched by state, person and day, and never shows a draft', async () => {
    const eli = await acme.join('Eli', ['employee'])
    const first = await seed('approved', { spentOn: '2026-11-30' }, { spentOn: '2026-12-02', amount: 1_000 })
    const second = await seedReport(superDb, acme.id, eli.id, { state: 'submitted', expenses: [{ amount: 2_000 }] })
    await seed('draft')
    const found = async (query: string) => {
      const { body } = await send('GET', `/review?${query}`)
      const ids = body.expenses.map((each: { id: string }) => each.id).sort()
      return { ids, amount: body.totals.amount }
    }
    const [a, b] = first.expenseIds
    const [c] = second.expenseIds
    expect(await found('')).toEqual({ ids: [a, b, c].sort(), amount: 7_650 })
    expect(await found('state=approved')).toEqual({ ids: [a, b].sort(), amount: 5_650 })
    expect(await found(`person=${eli.id}`)).toEqual({ ids: [c], amount: 2_000 })
    expect(await found('from=2026-12-01&to=2026-12-01')).toEqual({ ids: [c], amount: 2_000 })
    expect(await found('state=reimbursed')).toEqual({ ids: [], amount: 0 })
    for (const query of ['state=draft', 'state=', 'from=2026-02-30', 'from=2026-12-02&to=2026-12-01', 'before=x']) {
      expect(await send('GET', `/review?${query}`), query).toEqual(refused(400, 'INVALID_REQUEST'))
    }
    expect(await acme.olga.send('GET', '/review')).toEqual(refused(403, 'FORBIDDEN'))
  })

  test('comes page by page, a report after the other, and the totals are of all of it', async () => {
    const reports = [await seed('approved', {}, {}, {}), await seed('submitted', {}, {})]
    const pages: { ids: string[]; reports: string[] }[] = []
    let next: string | null = null
    do {
      const { body } = await send('GET', `/review?limit=2${next === null ? '' : `&before=${next}`}`)
      type Row = { id: string; report: { id: string } }
      pages.push({
        ids: body.expenses.map((each: Row) => each.id),
        reports: body.expenses.map((each: Row) => each.report.id),
      })
      expect(body.totals).toEqual({ expenses: 5, amount: 5 * 4_650, currency: 'CHF' })
      next = body.next
    } while (next !== null)
    expect(pages.map(({ ids }) => ids.length)).toEqual([2, 2, 1])
    expect(pages.flatMap(({ ids }) => ids).sort()).toEqual(reports.flatMap(({ expenseIds }) => expenseIds).sort())
    const [older, newer] = reports.map(({ id }) => id)
    expect(pages.flatMap((page) => page.reports)).toEqual([newer, newer, older, older, older])
  })

  test('says what the whole report comes to, whatever part of it is asked for', async () => {
    const { id } = await seed(
      'reviewed',
      { spentOn: '2026-02-10', amount: 10_000 },
      { spentOn: '2026-10-10', amount: 90_000 },
    )
    const whole = { id, expenses: 2, amount: 100_000 }
    const period = await send('GET', '/review?state=reviewed&from=2026-01-01&to=2026-03-31')
    expect(period.body.totals).toEqual({ expenses: 1, amount: 10_000, currency: 'CHF' })
    expect(period.body.expenses).toMatchObject([{ report: whole, companyAmount: 10_000 }])
    const page = await send('GET', '/review?limit=1')
    expect(page.body.expenses).toMatchObject([{ report: whole }])
  })

  test('shows a trip by its two ends', async () => {
    const { expenseId } = await approved({ kind: 'mileage', merchant: null, tripMetres: 62_000 })
    expect((await send('GET', '/review')).body.expenses).toMatchObject([
      { id: expenseId, merchant: null, trip: { from: 'Geneva', to: 'Lausanne', metres: 62_000 } },
    ])
    expect(await superDb.$count(expenseLine, eq(expenseLine.expenseId, expenseId))).toBe(1)
  })
})
