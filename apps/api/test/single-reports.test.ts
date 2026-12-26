import { randomUUID } from 'node:crypto'
import { eq, inArray } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { createDb, type Db, type Tx } from '../src/db/client.ts'
import { nextNumber } from '../src/db/counters.ts'
import { expense, report } from '../src/db/expense-schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import { errorCode } from '../src/error-code.ts'
import { seedExpense, seedSubmission } from './support/expenses.ts'
import { insertCompany, insertMember, insertPerson } from './support/identity-rows.ts'
import { untilWaiting } from './support/locks.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'

// What the database refuses by itself about the report of an expense that is sent on its own.

let database: TestDatabase
let db: Db
let superDb: Db
let company: string
let olga: string

beforeAll(async () => {
  database = await createTestDatabase()
  db = createDb(database.appUrl)
  superDb = createDb(database.superuserUrl)
})

afterAll(async () => {
  await Promise.all([db, superDb].map((handle) => handle?.$client.end()))
  await database?.drop()
})

beforeEach(async () => {
  company = await insertCompany(superDb, 'Acme')
  olga = (await insertPerson(superDb, 'Olga')).id
  await insertMember(superDb, company, olga, ['employee'])
})

const inCompany = <T>(change: (tx: Tx) => Promise<T>) => withCompany(db, company, change)
const outcomeOf = (change: Promise<unknown>) => change.then(() => 'ok', errorCode)
const loose = () => seedExpense(superDb, company, olga)
const joinReport = (tx: Tx, reportId: string, ...ids: string[]) =>
  tx.update(expense).set({ reportId }).where(inArray(expense.id, ids))
const held = (reportId: string) => superDb.$count(expense, eq(expense.reportId, reportId))

async function addReport(single: boolean): Promise<string> {
  const id = randomUUID()
  await inCompany(async (tx) => {
    const number = await nextNumber(tx, company, 'report')
    await tx
      .insert(report)
      .values({ id, companyId: company, ownerId: olga, number, title: 'T', currency: 'CHF', single })
  })
  return id
}

describe('the report of an expense that is sent on its own', () => {
  test('takes one expense and no second, moved or new', async () => {
    const id = await addReport(true)
    const [first, second] = [await loose(), await loose()]
    expect(await outcomeOf(inCompany((tx) => joinReport(tx, id, first)))).toBe('ok')
    expect(await outcomeOf(inCompany((tx) => joinReport(tx, id, second)))).toBe('RB011')
    const added = { companyId: company, ownerId: olga, reportId: id, kind: 'purchase' } as const
    expect(await outcomeOf(inCompany((tx) => tx.insert(expense).values(added)))).toBe('RB011')
    // Naming the report that it is in already changes nothing.
    expect(await outcomeOf(inCompany((tx) => joinReport(tx, id, first)))).toBe('ok')
    expect(await held(id)).toBe(1)
  })

  test('takes no two in one statement', async () => {
    const id = await addReport(true)
    const [first, second] = [await loose(), await loose()]
    expect(await outcomeOf(inCompany((tx) => joinReport(tx, id, first, second)))).toBe('RB011')
    const added = { companyId: company, ownerId: olga, reportId: id, kind: 'purchase' } as const
    expect(await outcomeOf(inCompany((tx) => tx.insert(expense).values([added, added])))).toBe('RB011')
    expect(await held(id)).toBe(0)
  })

  test('takes one of two that join at the same moment', async () => {
    const id = await addReport(true)
    const [first, second] = [await loose(), await loose()]
    const joined = Promise.withResolvers<void>()
    const outcomes = await Promise.all([
      outcomeOf(
        inCompany(async (tx) => {
          await joinReport(tx, id, first)
          joined.resolve()
          await untilWaiting(superDb, 1)
        }),
      ),
      joined.promise.then(() => outcomeOf(inCompany((tx) => joinReport(tx, id, second)))),
    ])
    expect(outcomes).toEqual(['ok', 'RB011'])
    expect(await held(id)).toBe(1)
  })

  test('takes another once the first has left', async () => {
    const id = await addReport(true)
    const [first, second] = [await loose(), await loose()]
    await inCompany((tx) => joinReport(tx, id, first))
    await inCompany((tx) => tx.update(expense).set({ reportId: null }).where(eq(expense.id, first)))
    expect(await outcomeOf(inCompany((tx) => joinReport(tx, id, second)))).toBe('ok')
  })

  test('is not sent without it', async () => {
    const id = await addReport(true)
    await seedSubmission(superDb, { companyId: company, reportId: id, round: 1, total: 0 })
    const send = inCompany((tx) => tx.update(report).set({ state: 'submitted' }).where(eq(report.id, id)))
    expect(await outcomeOf(send)).toBe('RB011')
  })

  test('stays one, and an ordinary report never becomes one', async () => {
    for (const single of [true, false]) {
      const id = await addReport(single)
      const change = inCompany((tx) => tx.update(report).set({ single: !single }).where(eq(report.id, id)))
      expect(await outcomeOf(change)).toBe('RB014')
    }
  })

  test('is not joined before it is committed', async () => {
    const id = randomUUID()
    const lunch = await loose()
    await inCompany(async (tx) => {
      const number = await nextNumber(tx, company, 'report')
      const values = { id, companyId: company, ownerId: olga, number, title: 'T', currency: 'CHF', single: true }
      await tx.insert(report).values(values)
      expect(await outcomeOf(inCompany((other) => joinReport(other, id, lunch)))).toBe('23503')
    })
  })
})

test('an ordinary report holds as many as wanted', async () => {
  const id = await addReport(false)
  const [first, second] = [await loose(), await loose()]
  expect(await outcomeOf(inCompany((tx) => joinReport(tx, id, first, second)))).toBe('ok')
  expect(await held(id)).toBe(2)
})
