import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { createDb, type Db } from '../src/db/client.ts'
import { expenseRule, ruleFinding } from '../src/db/expense-schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import { accountingOf } from '../src/settings/service.ts'
import { seedCategory, seedExpense, seedManager } from './support/expenses.ts'
import { lockLog, untilWaiting } from './support/locks.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { seedReceipt } from './support/purchases.ts'
import { answerOf, type Colleague, type ReportCompany, reportCompany } from './support/report-company.ts'
import { startTestServer } from './support/server.ts'

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let acme: ReportCompany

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
  await seedManager(superDb, acme.id, acme.eli.id, acme.marc.id)
  // The first who needs the settings writes them, and everybody else would wait for that.
  await withCompany(server.deps.db, acme.id, (tx) => accountingOf(tx, server.deps, acme.id))
})

/** An expense of this person for each of these files. The amounts are all different, so that only a file is alike. */
let amount = 1_000
async function expensesOf(person: Colleague, ...files: string[]): Promise<string[]> {
  const ids: string[] = []
  const categoryId = await seedCategory(superDb, acme.id)
  for (const file of files) {
    const receiptId = await seedReceipt(superDb, acme.id, person.id, file)
    ids.push(await seedExpense(superDb, acme.id, person.id, { receiptId, categoryId, amount: amount++ }))
  }
  return ids
}

async function draftOf(person: Colleague, expenseIds: string[]): Promise<string> {
  const id = randomUUID()
  const sent = await answerOf(person.call('POST', '/reports', { id, title: 'Dinner', expenseIds }))
  expect(sent.status).toBe(201)
  return id
}

/** Sends what each asks for at the same moment: none of them ends before all have gone as far as they can. */
async function together(...requests: (() => ReturnType<typeof answerOf>)[]) {
  const sent: ReturnType<typeof answerOf>[] = []
  await superDb.transaction(async (tx) => {
    // Every submission is written there, last of all.
    await lockLog(tx, acme.id)
    for (const request of requests) {
      sent.push(request())
      await untilWaiting(superDb, sent.length)
    }
  })
  return Promise.all(sent)
}

const submit = (person: Colleague, id: string) => () =>
  answerOf(person.call('POST', `/reports/${id}/submit`, { version: 1, explanations: [] }))
const sendAlone = (person: Colleague, id: string) => () =>
  answerOf(person.call('POST', '/expenses/submit', { expenses: [{ id, version: 1 }], explanations: [] }))
const duplicatesOf = (expenseId = '') =>
  superDb.$count(ruleFinding, and(eq(ruleFinding.expenseId, expenseId), eq(ruleFinding.kind, 'duplicate')))
const rule = (level: 'warn' | 'block') =>
  superDb
    .update(expenseRule)
    .set({ level })
    .where(and(eq(expenseRule.companyId, acme.id), eq(expenseRule.kind, 'duplicate')))

describe('two people who send the same file at the same moment', () => {
  test('in reports: the second one is marked', async () => {
    await rule('warn')
    // In another order in each report, so that neither may wait for the other for ever.
    const [first, second] = [randomUUID(), randomUUID()]
    const ofOlga = await expensesOf(acme.olga, first, second)
    const ofEli = await expensesOf(acme.eli, second, first)
    const answers = await together(
      submit(acme.olga, await draftOf(acme.olga, ofOlga)),
      submit(acme.eli, await draftOf(acme.eli, ofEli)),
    )
    expect(answers.map(({ status }) => status)).toEqual([200, 200])
    for (const id of ofOlga) expect(await duplicatesOf(id)).toBe(0)
    for (const id of ofEli) expect(await duplicatesOf(id)).toBe(1)
  })

  test('alone: the second one is stopped by a rule that blocks', async () => {
    await rule('block')
    const file = randomUUID()
    const [[ofOlga = ''], [ofEli = '']] = [await expensesOf(acme.olga, file), await expensesOf(acme.eli, file)]
    const answers = await together(sendAlone(acme.olga, ofOlga), sendAlone(acme.eli, ofEli))
    expect(answers.map(({ body }) => body.results[0].code)).toEqual([null, 'RULE_BLOCKS'])
  })

  test('two other files hold nobody up', async () => {
    await rule('block')
    const [[ofOlga = ''], [ofEli = '']] = [
      await expensesOf(acme.olga, randomUUID()),
      await expensesOf(acme.eli, randomUUID()),
    ]
    const answers = await together(sendAlone(acme.olga, ofOlga), sendAlone(acme.eli, ofEli))
    expect(answers.map(({ body }) => body.results[0].code)).toEqual([null, null])
  })
})
