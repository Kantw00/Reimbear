import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { createDb, type Db } from '../src/db/client.ts'
import { expenseChange, expenseRule, notice, report } from '../src/db/expense-schema.ts'
import { seedCategory } from './support/expenses.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { answerOf, type Colleague, type ReportCompany, reportCompany } from './support/report-company.ts'
import { startTestServer } from './support/server.ts'

// An expense that came back can be sent in another report, whose rounds have the same numbers.

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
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

async function ok(who: Colleague, method: string, url: string, body?: object) {
  const answer = await answerOf(who.call(method, url, body))
  expect(answer.status, `${method} ${url} ${JSON.stringify(answer.body)}`).toBeLessThan(300)
  return answer.body
}

async function draftOf(...expenseIds: string[]): Promise<string> {
  const id = randomUUID()
  await ok(olga, 'POST', '/reports', { id, title: 'Lyon supplier visit', expenseIds })
  return id
}

const versionOf = async (id: string) =>
  (await superDb.select({ version: report.version }).from(report).where(eq(report.id, id)))[0]?.version ?? 0
const submit = async (id: string, explanations: object[] = []) =>
  ok(olga, 'POST', `/reports/${id}/submit`, { version: await versionOf(id), explanations })
const approve = async (id: string) =>
  ok(acme.marc, 'POST', `/approvals/${id}/approve`, { version: await versionOf(id) })
const giveBack = async (id: string) =>
  ok(acme.alan, 'POST', `/review/${id}/return`, { version: await versionOf(id), reason: 'Another trip' })
const complete = async (id: string) =>
  ok(acme.alan, 'POST', '/review/complete', { reports: [{ id, version: await versionOf(id) }] })
const expenseNow = (id: string) => ok(olga, 'GET', `/expenses/${id}`)
const moveTo = async (id: string, reportId: string | null, changes: object = {}) =>
  ok(olga, 'PATCH', `/expenses/${id}`, { version: (await expenseNow(id)).version, reportId, ...changes })
const inReview = async (id: string) =>
  (await ok(acme.alan, 'GET', '/review')).expenses.find((each: { id: string }) => each.id === id)

/** A lunch of CHF 46.50 whose category allows CHF 40. */
async function dearLunch(): Promise<string> {
  const categoryId = await seedCategory(superDb, acme.id)
  await superDb
    .insert(expenseRule)
    .values({ companyId: acme.id, id: randomUUID(), kind: 'limit', categoryId, amount: 4_000, level: 'warn' })
  return acme.expense({ categoryId })
}
const about = (expenseId: string, text: string) => [{ expenseId, kind: 'limit', text }]
const limitsOf = (shown: { findings: { kind: string; explanation: string | null }[] }) =>
  shown.findings.filter(({ kind }) => kind === 'limit').map(({ explanation }) => explanation)

test('accounting sees the marks of the report that an expense is in, and not those of the one before', async () => {
  const lunch = await dearLunch()
  const [first, second] = [await draftOf(lunch), await draftOf()]
  await submit(first, about(lunch, 'With the client'))
  await approve(first)
  expect(limitsOf(await inReview(lunch))).toEqual(['With the client'])
  await giveBack(first)

  await moveTo(lunch, second)
  await submit(second, about(lunch, 'With the whole team'))
  expect(limitsOf(await inReview(lunch))).toEqual(['With the whole team'])
})

test('nobody is told of a correction that was made in another report', async () => {
  const lunch = await acme.expense()
  const [first, second] = [await draftOf(lunch), await draftOf()]
  await submit(first)
  await approve(first)
  const { version } = await inReview(lunch)
  const theirs = await seedCategory(superDb, acme.id)
  await ok(acme.alan, 'PATCH', `/review/expenses/${lunch}`, { version, categoryId: theirs })
  await giveBack(first)

  await moveTo(lunch, second)
  await submit(second)
  await approve(second)
  await complete(second)
  const told = and(eq(notice.companyId, acme.id), eq(notice.kind, 'report-corrected'))
  expect(await superDb.$count(notice, told)).toBe(0)
  const kept = await superDb.select().from(expenseChange).where(eq(expenseChange.expenseId, lunch))
  expect(kept.map(({ reportId, round }) => ({ reportId, round }))).toEqual([{ reportId: first, round: 1 }])
})

test('a correction starts from what the report sent, and not from what an earlier one did', async () => {
  const [one, two, three] = [
    await seedCategory(superDb, acme.id),
    await seedCategory(superDb, acme.id),
    await seedCategory(superDb, acme.id),
  ]
  const lunch = await acme.expense({ categoryId: one })
  const correctTo = async (categoryId: string) =>
    ok(acme.alan, 'PATCH', `/review/expenses/${lunch}`, { version: (await inReview(lunch)).version, categoryId })
  const [first, second] = [await draftOf(lunch), await draftOf()]
  await submit(first)
  await approve(first)
  await correctTo(two)
  await giveBack(first)

  await moveTo(lunch, second, { categoryId: three })
  await submit(second)
  await approve(second)
  await correctTo(one)
  await complete(second)
  // From the second category to the first one would be no change at all.
  const { expenses } = await ok(olga, 'GET', `/reports/${second}`)
  expect(expenses[0].corrected).toMatchObject({ categoryId: { from: three, to: one } })
  const told = and(eq(notice.companyId, acme.id), eq(notice.kind, 'report-corrected'))
  expect(await superDb.$count(notice, told)).toBe(1)
})

test('what somebody said last of an expense is offered to them, whichever report it was sent in', async () => {
  const lunch = await dearLunch()
  const [first, second] = [await draftOf(lunch), await draftOf()]
  for (const text of ['With the client', 'With two clients']) {
    await submit(first, about(lunch, text))
    await ok(olga, 'POST', `/reports/${first}/withdraw`, { version: await versionOf(first) })
  }
  await moveTo(lunch, second)
  await submit(second, about(lunch, 'With the whole team'))
  await ok(olga, 'POST', `/reports/${second}/withdraw`, { version: await versionOf(second) })

  // The first report had one round more than the second one.
  await moveTo(lunch, null)
  expect(limitsOf(await expenseNow(lunch))).toEqual(['With the whole team'])
})
