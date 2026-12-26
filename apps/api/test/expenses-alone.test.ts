import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { createDb, type Db } from '../src/db/client.ts'
import { expense, expenseRule, mileageTrip, notice, report, ruleFinding } from '../src/db/expense-schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import { moveReport } from '../src/reports/engine.ts'
import { seedCategory, seedExpense } from './support/expenses.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import {
  answerOf,
  type Colleague,
  type ReportCompany,
  readFields,
  refused,
  reportCompany,
} from './support/report-company.ts'
import { startTestServer } from './support/server.ts'

// Expenses that are sent on their own, without a report that the person made.

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
/** Every test has a company of its own. */
let acme: ReportCompany
let olga: Colleague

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
  acme = await reportCompany(superDb, server.call)
  olga = acme.olga
})

type Result = { id: string; reportId: string | null; code: string | null; [more: string]: unknown }

async function send(expenses: { id: string; version: number }[], explanations: object[] = []): Promise<Result[]> {
  const { status, body } = await answerOf(olga.call('POST', '/expenses/submit', { expenses, explanations }))
  expect(status).toBe(200)
  return body.results
}
async function sendOne(id: string, version = 1): Promise<Result> {
  const [result] = await send([{ id, version }])
  if (!result) throw new Error('There is no result')
  return result
}
async function reportOf(result: Result) {
  const [row] = await superDb
    .select()
    .from(report)
    .where(eq(report.id, result.reportId ?? ''))
  if (!row) throw new Error('The report was not found')
  return row
}
const refuse = (reportId: string | null) =>
  withCompany(server.deps.db, acme.id, (tx) =>
    moveReport(tx, server.deps, {
      companyId: acme.id,
      reportId: reportId ?? '',
      action: 'refuse',
      by: { as: 'approver', userId: acme.marc.id, actingFor: null },
      reason: 'Which client?',
    }),
  )
const reportsOfCompany = () => superDb.select().from(report).where(eq(report.companyId, acme.id)).orderBy(report.number)

describe('expenses sent on their own', () => {
  test('twenty at once, two of them incomplete: eighteen are sent, and sending all again changes nothing', async () => {
    const ids: string[] = []
    for (let n = 0; n < 20; n++)
      ids.push(await acme.expense({ amount: 1000 + n, ...(n % 10 === 5 && { merchant: null }) }))
    const all = ids.map((id) => ({ id, version: 1 }))
    const results = await send(all)
    expect(results.map(({ id }) => id)).toEqual(ids)
    const incomplete = [ids[5], ids[15]]
    for (const { id, reportId, code, missing } of results) {
      if (incomplete.includes(id)) {
        expect({ reportId, code, missing }).toEqual({
          reportId: null,
          code: 'EXPENSES_INCOMPLETE',
          missing: ['merchant'],
        })
      } else expect({ isSent: reportId !== null, code }).toEqual({ isSent: true, code: null })
    }
    const stored = await reportsOfCompany()
    // The numbers of the company have no gap where an expense was refused.
    expect(stored.map(({ number }) => number)).toEqual(Array.from({ length: 18 }, (_, index) => index + 1))
    for (const row of stored) expect(row).toMatchObject({ single: true, state: 'submitted', title: 'Café du Port' })

    expect(await send(all)).toEqual(results)
    expect(await reportsOfCompany()).toEqual(stored)
  })

  test('one that is sent twice at the same moment is sent once', async () => {
    for (let round = 0; round < 5; round++) {
      const lunch = await acme.expense()
      const results = await Promise.all([sendOne(lunch), sendOne(lunch), sendOne(lunch)])
      expect(new Set(results.map(({ reportId }) => reportId)).size).toBe(1)
      expect(results.map(({ code }) => code)).toEqual([null, null, null])
    }
    expect(await reportsOfCompany()).toHaveLength(5)
  })

  test('are called by their merchant in Latin letters, or by the way of their trip', async () => {
    const dinner = await acme.expense({ merchant: 'Ταβέρνα', merchantLatin: 'Taverna' })
    const trip = await acme.expense({ kind: 'mileage', merchant: null, amount: 4650, tripMetres: 62_000 })
    const far = await acme.expense({ kind: 'mileage', merchant: null, amount: 4650, tripMetres: 62_000 })
    await superDb
      .update(mileageTrip)
      .set({ fromPlace: 'a'.repeat(200), toPlace: 'b'.repeat(200) })
      .where(eq(mileageTrip.expenseId, far))
    const titles: string[] = []
    for (const id of [dinner, trip, far]) titles.push((await reportOf(await sendOne(id))).title)
    expect(titles).toEqual(['Taverna', 'Geneva – Lausanne', 'a'.repeat(200)])
  })

  test('say each why they are not sent, and hold up no other', async () => {
    const categoryId = await seedCategory(superDb, acme.id)
    await superDb
      .insert(expenseRule)
      .values({ companyId: acme.id, kind: 'limit', categoryId, amount: 10, level: 'block' })
    const inReport = await acme.expense()
    const body = { id: randomUUID(), title: 'Lyon', expenseIds: [inReport] }
    expect((await olga.call('POST', '/reports', body)).statusCode).toBe(201)
    const doubted = await acme.expense({ receiptId: await acme.receipt(readFields(['total'])) })
    const blocked = await acme.expense({ categoryId })
    const [ofEli, stale, fine] = [
      await seedExpense(superDb, acme.id, acme.eli.id),
      await acme.expense(),
      await acme.expense(),
    ]
    const results = await send([
      { id: inReport, version: 2 },
      { id: doubted, version: 1 },
      { id: blocked, version: 1 },
      { id: ofEli, version: 1 },
      { id: randomUUID(), version: 1 },
      { id: stale, version: 7 },
      { id: fine, version: 1 },
    ])
    expect(results.map(({ code }) => code)).toEqual([
      'EXPENSE_IN_REPORT',
      'UNCONFIRMED_FIELDS',
      'RULE_BLOCKS',
      'UNKNOWN_EXPENSE',
      'UNKNOWN_EXPENSE',
      'CHANGED_MEANWHILE',
      null,
    ])
    expect(results[1]).toMatchObject({ fields: ['total'] })
    expect(results[2]).toMatchObject({ findings: [{ expenseId: blocked, kind: 'limit', level: 'block' }] })
    expect((await reportsOfCompany()).map(({ single }) => single)).toEqual([false, true])
  })

  test('keep what the person says of what was found', async () => {
    const [lunch, dinner] = [await acme.expense(), await acme.expense({ amount: 100 })]
    const explanations = [{ expenseId: dinner, kind: 'receipt-required', text: 'The machine printed none' }]
    const sent = [lunch, dinner].map((id) => ({ id, version: 1 }))
    await send(sent, explanations)
    const said = async (id: string) =>
      (
        await superDb
          .select()
          .from(ruleFinding)
          .where(and(eq(ruleFinding.expenseId, id), eq(ruleFinding.kind, 'receipt-required')))
      ).map(({ explanation }) => explanation)
    expect(await said(lunch)).toEqual([null])
    expect(await said(dinner)).toEqual(['The machine printed none'])
    const stray = { expenses: sent, explanations: [{ ...explanations[0], expenseId: randomUUID() }] }
    expect(await answerOf(olga.call('POST', '/expenses/submit', stray))).toEqual(refused(400, 'INVALID_REQUEST'))
  })

  test('are at most 50', async () => {
    const expenses = Array.from({ length: 51 }, () => ({ id: randomUUID(), version: 1 }))
    for (const sent of [expenses, []]) {
      const body = { expenses: sent, explanations: [] }
      expect(await answerOf(olga.call('POST', '/expenses/submit', body))).toEqual(refused(400, 'INVALID_REQUEST'))
    }
  })
})

describe('one that came back', () => {
  test('is corrected and sent again in the same report, under its new name', async () => {
    const lunch = await acme.expense()
    const first = await sendOne(lunch)
    await refuse(first.reportId)
    const change = { version: 2, merchant: 'Café de la Gare' }
    expect((await olga.call('PATCH', `/expenses/${lunch}`, change)).statusCode).toBe(200)
    expect(await sendOne(lunch, 2)).toMatchObject({ reportId: null, code: 'CHANGED_MEANWHILE' })
    expect(await sendOne(lunch, 3)).toEqual(first)
    expect(await reportOf(first)).toMatchObject({ state: 'submitted', round: 2, title: 'Café de la Gare', number: 1 })
    expect(await reportsOfCompany()).toHaveLength(1)
  })

  test('proposes what was said of each finding the last time', async () => {
    const dinner = await acme.expense({ amount: 100 })
    const kind = 'receipt-required'
    const said = async () => {
      const { body } = await answerOf(olga.call('GET', `/expenses/${dinner}`))
      return body.findings.find((found: { kind: string }) => found.kind === kind)?.explanation
    }
    expect(await said()).toBeNull()
    const explain = (text: string) => [{ expenseId: dinner, kind, text }]
    const { reportId } = (await send([{ id: dinner, version: 1 }], explain('The machine printed none')))[0] as Result
    await refuse(reportId)
    expect(await said()).toBe('The machine printed none')
    const { body: back } = await answerOf(olga.call('GET', `/reports/${reportId}`))
    expect(back.expenses[0].findings).toMatchObject([{ kind, explanation: 'The machine printed none' }])
    await send([{ id: dinner, version: 2 }], explain('It was out of paper'))
    await refuse(reportId)
    expect(await said()).toBe('It was out of paper')
    // What is proposed is said again only if the person sends it.
    await sendOne(dinner, 2)
    await refuse(reportId)
    expect(await said()).toBeNull()
  })

  test('is read with what was said the first time, once a person who took it back sends that again', async () => {
    const dinner = await acme.expense({ amount: 100 })
    const kind = 'receipt-required'
    const said = [{ expenseId: dinner, kind, text: 'Lost it in the train' }]
    const { reportId } = (await send([{ id: dinner, version: 1 }], said))[0] as Result
    const taken = await olga.call('POST', `/reports/${reportId}/withdraw`, {
      version: (await reportOf({ reportId } as Result)).version,
    })
    expect(taken.statusCode).toBe(200)
    const { body: draft } = await answerOf(olga.call('GET', `/reports/${reportId}`))
    const [held] = draft.expenses
    const text = held.findings.find((found: { kind: string }) => found.kind === kind).explanation
    await send([{ id: dinner, version: held.version }], [{ expenseId: dinner, kind, text }])
    const { body: read } = await answerOf(acme.marc.call('GET', `/reports/${reportId}`))
    expect(read).toMatchObject({ state: 'submitted', round: 2 })
    expect(read.expenses[0].findings).toMatchObject([{ kind, explanation: 'Lost it in the train' }])
  })

  test('is sent again as a report too, and gets a new one after it was elsewhere', async () => {
    const lunch = await acme.expense()
    const first = await sendOne(lunch)
    await refuse(first.reportId)
    const again = { version: 3, explanations: [] }
    expect((await olga.call('POST', `/reports/${first.reportId}/submit`, again)).statusCode).toBe(200)
    await refuse(first.reportId)
    expect((await olga.call('PATCH', `/expenses/${lunch}`, { version: 2, reportId: null })).statusCode).toBe(200)
    const second = await sendOne(lunch, 3)
    expect(second).toMatchObject({ code: null })
    expect(second.reportId).not.toBe(first.reportId)
    expect((await reportOf(second)).number).toBe(2)
  })
})

test('a second expense never enters the report of one, whatever the order', async () => {
  const lunch = await acme.expense()
  const { reportId } = await sendOne(lunch)
  await refuse(reportId)
  const other = await acme.expense()
  const tripId = await acme.expense({ kind: 'mileage', merchant: null, tripMetres: 62_000 })
  const enter = () =>
    Promise.all([
      answerOf(olga.call('PATCH', `/reports/${reportId}`, { version: 3, add: [other] })),
      answerOf(olga.call('PATCH', `/expenses/${other}`, { version: 1, reportId })),
      answerOf(olga.call('POST', '/expenses', { id: randomUUID(), reportId })),
      answerOf(olga.call('PATCH', `/mileage/${tripId}`, { version: 1, reportId })),
    ])
  const isSingle = refused(409, 'REPORT_IS_SINGLE')
  expect(await enter()).toEqual([isSingle, isSingle, isSingle, isSingle])
  // Nor once the first one has left.
  expect((await olga.call('PATCH', `/expenses/${lunch}`, { version: 2, reportId: null })).statusCode).toBe(200)
  expect(await enter()).toEqual([isSingle, isSingle, isSingle, isSingle])
  expect(await superDb.$count(expense, eq(expense.reportId, reportId ?? ''))).toBe(0)
})

test('a comment on it is about the expense, for there is no report', async () => {
  const lunch = await acme.expense()
  const { reportId } = await sendOne(lunch)
  await refuse(reportId)
  await sendOne(lunch, 2)
  const said = await answerOf(olga.call('POST', `/reports/${reportId}/comments`, { body: 'With two clients' }))
  expect(said).toMatchObject({ status: 201, body: { expenseId: lunch, by: { userId: olga.id, name: 'Olga' } } })
  const told = await superDb
    .select({ userId: notice.userId, data: notice.data })
    .from(notice)
    .where(and(eq(notice.companyId, acme.id), eq(notice.kind, 'comment-added')))
  expect(told).toEqual([{ userId: acme.marc.id, data: { expenseId: lunch, single: 'true' } }])
})
