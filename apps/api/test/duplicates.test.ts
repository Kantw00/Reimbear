import { performance } from 'node:perf_hooks'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createDb, type Db } from '../src/db/client.ts'
import { expense } from '../src/db/expense-schema.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { buyersIn, seedReceipt } from './support/purchases.ts'
import { startTestServer } from './support/server.ts'

// What a company with very many equal expenses costs those who share its server. Which duplicates are found is in
// `expenses.test.ts`, and here what stays the same among more of them than are named.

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

const lunch = {
  country: 'CH',
  currency: 'CHF',
  amount: 4650,
  lines: [{ vatRate: 810, gross: 4650 }],
  merchant: 'Café du Port',
  spentOn: '2026-12-01',
}

type Buyer = Awaited<ReturnType<typeof buyersIn>>['first']

/** Copies an expense, each copy a second younger than the one before it. `changes` are columns, by their names. */
async function copies(id: string, count: number, changes: object = {}): Promise<void> {
  await superDb.execute(sql`
    insert into app.expense
    select c.* from app.expense as e, generate_series(1, ${count}::int) as n, jsonb_populate_record(
      e, ${JSON.stringify(changes)}::jsonb || jsonb_build_object(
        'id', gen_random_uuid(), 'created_at', e.created_at + n * interval '1 second'
      )
    ) as c
    where e.id = ${id}`)
}

const othersIn = ({ body }: { body: { findings: { kind: string; otherExpenseId: string | null }[] } }) =>
  body.findings.filter(({ kind }) => kind === 'duplicate').map(({ otherExpenseId }) => otherExpenseId)

const idsBy = async (buyer: Buyer, where: ReturnType<typeof sql>) => {
  const rows = await superDb
    .select({ id: expense.id })
    .from(expense)
    .where(and(eq(expense.ownerId, buyer.id), where))
    .orderBy(expense.createdAt, expense.id)
  return rows.map(({ id }) => id)
}

describe('among more duplicates than are named', () => {
  test('come first those that were sent in another report, then the oldest', async () => {
    const { first: ada } = await buyersIn(server, superDb, 'CH')
    const { body: own } = await ada.buy(lunch)
    await copies(own.id, 12)
    // The youngest of all. The day and the shop are others too: the receipt alone makes them the same.
    const other = { locked_at: new Date().toISOString(), report_id: await ada.newReport(), spent_on: '2026-11-30' }
    await copies(own.id, 3, { ...other, created_at: new Date(Date.now() + 86_400_000).toISOString() })

    const sent = await idsBy(ada, sql`${expense.lockedAt} is not null`)
    const beside = (await idsBy(ada, sql`${expense.lockedAt} is null`)).filter((id) => id !== own.id)
    expect([sent.length, beside.length]).toEqual([3, 12])
    expect(othersIn(await ada.read(own.id))).toEqual([...sent, ...beside.slice(0, 7)])
  })

  test('those of another shop, day, amount or currency take no place', async () => {
    const { first: ada, second: ben } = await buyersIn(server, superDb, 'CH', ['Ada', 'Ben'])
    for (const changes of [{ merchant: 'Bistro' }, { spentOn: '2026-12-02' }, { country: 'DE', currency: 'EUR' }]) {
      const { currency, country } = { ...lunch, ...changes }
      const lines = country === 'CH' ? lunch.lines : []
      const { body } = await ada.buy({ ...lunch, ...changes, currency, lines, receiptId: null })
      await copies(body.id, 20)
    }
    await copies((await ben.buy({ ...lunch, receiptId: null })).body.id, 20)
    const { body: own } = await ada.buy(lunch)
    const { body: twin } = await ada.buy({ ...lunch, merchant: 'CAFÉ  du-Port' })
    expect(othersIn(await ada.read(own.id))).toEqual([])
    const { body: same } = await ada.buy({ ...lunch, merchant: 'cafe du port!' })
    expect(othersIn(await ada.read(own.id))).toEqual([same.id])
    // Without its hyphen, `du-Port` is one word.
    expect(othersIn(await ada.read(twin.id))).toEqual([])
  })

  test('a receipt that is put in another expense, or taken away, is followed', async () => {
    const { id: company, first: ada, second: ben } = await buyersIn(server, superDb, 'CH', ['Ada', 'Ben'])
    const [mine, theirs] = [
      await seedReceipt(superDb, company, ada.id, 'x'),
      await seedReceipt(superDb, company, ben.id, 'x'),
    ]
    const { body: sent } = await ben.buy({ ...lunch, receiptId: theirs })
    await superDb.update(expense).set({ lockedAt: new Date() }).where(eq(expense.id, sent.id))
    const { body: own } = await ada.buy({ ...lunch, amount: 900, lines: [{ vatRate: 810, gross: 900 }] })
    expect(othersIn(await ada.read(own.id))).toEqual([])
    expect(othersIn(await ada.change(own.id, { version: 1, receiptId: mine }))).toEqual([null])
    expect(othersIn(await ada.change(own.id, { version: 2, receiptId: null }))).toEqual([])
  })
})

test('a trip whose way changes is no longer the same as another', async () => {
  const { first: ada } = await buyersIn(server, superDb, 'CH')
  const vehicleId = await ada.addVehicle({ optionId: null })
  const [one, two] = [await ada.addTrip(vehicleId, '2026-12-01', 100), await ada.addTrip(vehicleId, '2026-12-01', 100)]
  expect(othersIn(await ada.read(two))).toEqual([one])
  expect((await ada.send('PATCH', `/mileage/${two}`, { version: 1, to: 'Nice' })).status).toBe(200)
  expect(othersIn(await ada.read(two))).toEqual([])
  expect((await ada.send('PATCH', `/mileage/${one}`, { version: 1, to: 'nice!' })).status).toBe(200)
  expect(othersIn(await ada.read(two))).toEqual([one])
})

describe('a report of 500 expenses with 20,000 equal ones around it', () => {
  /**
   * How long the only thread was busy with the reading of a report, without the time that it waited for the database. Each
   * of its 500 expenses names ten others.
   */
  async function busyMs(reader: Buyer, reportId: string): Promise<number> {
    const before = performance.eventLoopUtilization()
    const { status, body } = await reader.send('GET', `/reports/${reportId}`)
    const { active } = performance.eventLoopUtilization(before)
    expect([status, body.expenses.length]).toEqual([200, 500])
    expect(body.expenses.every((each: { findings: [] }) => othersIn({ body: each }).length === 10)).toBe(true)
    return active
  }

  test('keeps the thread that every company shares hardly longer than a report with few', {
    timeout: 120_000,
  }, async () => {
    const { first: ada, second: ben } = await buyersIn(server, superDb, 'CH', ['Ada', 'Ben'])
    const many = await ada.newReport()
    const { body: own } = await ada.buy({ ...lunch, reportId: many })
    await copies(own.id, 499)
    // Half of them were sent, and half have only the day and the amount, or only the receipt.
    const sent = { report_id: null, locked_at: new Date().toISOString() }
    await copies(own.id, 5_000, sent)
    await copies(own.id, 5_000, { ...sent, spent_on: '2026-11-30' })
    await copies(own.id, 5_000, { report_id: null, receipt_id: null })
    await copies(own.id, 5_000, { report_id: null, spent_on: '2026-11-30' })
    expect(await superDb.$count(expense, eq(expense.ownerId, ada.id))).toBe(20_500)

    // Each of these is equal to 19 others, and to no other.
    const few = await ben.newReport()
    for (let amount = 1_001; amount <= 1_025; amount++) {
      const { body } = await ben.buy({ ...lunch, amount, lines: [{ vatRate: 810, gross: amount }], reportId: few })
      await copies(body.id, 19)
    }

    // The two are compared with each other, and not with a number of milliseconds, which would measure the machine. The
    // shortest of a few counts, because a machine that is busy with other work makes any of them longer.
    const times: Record<'few' | 'many', number[]> = { few: [], many: [] }
    for (let time = 0; time < 5; time++) {
      times.few.push(await busyMs(ben, few))
      times.many.push(await busyMs(ada, many))
    }
    expect(Math.min(...times.many) / Math.min(...times.few)).toBeLessThan(2)
  })
})
