import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { businessTasks } from '../src/business/register.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { accountingSettings, expense, notice, personSettings, report } from '../src/db/expense-schema.ts'
import { companySettings } from '../src/db/schema.ts'
import { remind, workingDaysAfter } from '../src/notices/reminders.ts'
import { seedApproval, seedExpense, seedReport } from './support/expenses.ts'
import { queuedTo, seedCompany, seedMember, seedPerson } from './support/identity.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { startTestServer } from './support/server.ts'

type Person = Awaited<ReturnType<typeof seedPerson>>

// Wednesday the 9th of December 2026, at noon in Zurich.
const NOW = new Date('2026-12-09T11:00:00Z')
const DAY_MS = 86_400_000
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS)

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let acme: string
let owner: Person
let manager: Person
let second: Person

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

// Each test has its own company and its own people. A pass goes through the companies of the other tests as well.
beforeEach(async () => {
  acme = (await seedCompany(superDb)).id
  owner = await seedPerson(superDb, { email: `owner@${acme}.test`, name: 'Ben' })
  manager = await seedPerson(superDb, { email: `manager@${acme}.test`, name: 'Mia' })
  second = await seedPerson(superDb, { email: `second@${acme}.test`, name: 'Sam' })
  await seedMember(superDb, acme, owner.id, ['employee'])
  await seedMember(superDb, acme, manager.id, ['manager'])
  await seedMember(superDb, acme, second.id, ['manager'])
  await superDb.insert(personSettings).values({ companyId: acme, userId: owner.id, managerId: manager.id })
  await superDb.insert(accountingSettings).values({ companyId: acme, secondApproverId: second.id })
})

const pass = (now = NOW) => remind(server.deps, now)
const told = async () =>
  (await superDb.select().from(notice).where(eq(notice.companyId, acme)).orderBy(notice.createdAt)).map(
    ({ kind, userId, reportId, data }) => ({
      kind,
      userId,
      reportId,
      data,
    }),
  )

const emailed = async (template: 'approval-waiting' | 'expense-waiting') =>
  (await queuedTo(superDb, template)).filter((address) => address.endsWith(`@${acme}.test`))

async function submitted(submittedAt: Date, options: { needsSecond?: boolean } = {}): Promise<string> {
  const { id } = await seedReport(superDb, acme, owner.id, { state: 'submitted', expenses: [{}], ...options })
  await superDb.update(report).set({ submittedAt }).where(eq(report.id, id))
  return id
}

async function loose(updatedAt: Date, input: Parameters<typeof seedExpense>[3] = {}): Promise<string> {
  return seedExpense(superDb, acme, owner.id, { ...input, createdAt: updatedAt, updatedAt })
}

test('the reminders are a periodic task of the server', () => {
  expect(businessTasks(server.deps).map(({ name }) => name)).toContain('notices:reminders')
})

test.each([
  ['a Monday', '2026-12-07T09:30:00Z', '2026-12-10T09:30:00Z'],
  ['a Wednesday', '2026-12-02T09:30:00Z', '2026-12-07T09:30:00Z'],
  ['a Friday', '2026-12-04T09:30:00Z', '2026-12-09T09:30:00Z'],
  ['a Saturday', '2026-12-05T09:30:00Z', '2026-12-09T09:30:00Z'],
  // It is Monday in Zurich already.
  ['the end of a Sunday in UTC', '2026-12-06T23:30:00Z', '2026-12-09T23:30:00Z'],
])('three working days after %s', (_, from, until) => {
  expect(workingDaysAfter(new Date(from), 3, 'Europe/Zurich').toISOString()).toBe(new Date(until).toISOString())
})

describe('a report that waits', () => {
  test('is recalled to whoever can approve it, after three working days', async () => {
    const late = await submitted(new Date('2026-12-04T10:59:00Z'))
    await submitted(new Date('2026-12-04T11:01:00Z'))
    await pass()
    expect(await told()).toEqual([
      { kind: 'approval-waiting', userId: manager.id, reportId: late, data: { round: '1' } },
    ])
    expect(await emailed('approval-waiting')).toEqual([manager.email])
  })

  test('is recalled once, however many passes there are, even at the same moment', async () => {
    await submitted(daysAgo(10))
    await loose(daysAgo(40))
    await Promise.all([pass(), pass(), pass()])
    await pass()
    await pass(new Date(NOW.getTime() + 30 * DAY_MS))
    expect((await told()).map(({ kind }) => kind).sort()).toEqual(['approval-waiting', 'expense-waiting'])
    expect(await emailed('approval-waiting')).toHaveLength(1)
    expect(await emailed('expense-waiting')).toHaveLength(1)
  })

  test('is recalled again in its next round', async () => {
    const id = await submitted(daysAgo(10))
    await superDb
      .insert(notice)
      .values({ companyId: acme, userId: manager.id, kind: 'approval-waiting', reportId: id, data: { round: '0' } })
    await pass()
    expect((await told()).map(({ data }) => data)).toEqual([{ round: '0' }, { round: '1' }])
  })

  test('at the second level is recalled to the second approver, from the first approval on', async () => {
    const approvedOn = async (decidedAt: Date) => {
      const id = await submitted(daysAgo(20), { needsSecond: true })
      await seedApproval(superDb, { companyId: acme, reportId: id, level: 1, actorId: manager.id, decidedAt })
      await superDb.update(report).set({ level: 2 }).where(eq(report.id, id))
      return id
    }
    await approvedOn(daysAgo(1))
    const late = await approvedOn(daysAgo(9))
    await pass()
    expect(await told()).toEqual([
      { kind: 'approval-waiting', userId: second.id, reportId: late, data: { round: '1' } },
    ])
  })

  test('is recalled to the substitute too while the manager is away', async () => {
    await superDb.insert(personSettings).values({
      companyId: acme,
      userId: manager.id,
      substituteId: second.id,
      substituteFrom: '2026-12-09',
      substituteUntil: '2026-12-09',
    })
    await submitted(daysAgo(10))
    await pass()
    expect((await told()).map(({ userId }) => userId).sort()).toEqual([manager.id, second.id].sort())
  })

  test('is recalled to nobody once it is decided or back with its owner', async () => {
    await seedReport(superDb, acme, owner.id, { state: 'approved', expenses: [{}] })
    await seedReport(superDb, acme, owner.id, { state: 'draft', expenses: [{}] })
    await superDb
      .update(report)
      .set({ submittedAt: daysAgo(10) })
      .where(eq(report.companyId, acme))
    await pass()
    expect(await told()).toEqual([])
  })
})

describe('expenses in no report', () => {
  test('are recalled to their owner once, together, after 30 days', async () => {
    const ids = [await loose(daysAgo(31)), await loose(daysAgo(30))]
    await loose(daysAgo(29))
    await pass()
    const [only, ...others] = await told()
    expect(others).toEqual([])
    expect(only).toMatchObject({ kind: 'expense-waiting', userId: owner.id, reportId: null })
    expect(only?.data.expenseIds?.split(' ').sort()).toEqual(ids.sort())
    expect(await emailed('expense-waiting')).toEqual([owner.email])

    await pass(new Date(NOW.getTime() + DAY_MS))
    expect(await told()).toHaveLength(2)
    await pass(new Date(NOW.getTime() + 2 * DAY_MS))
    expect(await told()).toHaveLength(2)
  })

  test('are not recalled when they are in a report, withdrawn or changed since', async () => {
    const { expenseIds } = await seedReport(superDb, acme, owner.id, { state: 'draft', expenses: [{}] })
    await superDb
      .update(expense)
      .set({ createdAt: daysAgo(40), updatedAt: daysAgo(40) })
      .where(eq(expense.id, expenseIds[0] ?? ''))
    await loose(daysAgo(40), { withdrawnAt: daysAgo(35), lockedAt: daysAgo(38) })
    const edited = await loose(daysAgo(40))
    await superDb
      .update(expense)
      .set({ updatedAt: daysAgo(2) })
      .where(eq(expense.id, edited))
    await pass()
    expect(await told()).toEqual([])
  })
})

test('notices are kept for 180 days, and what they recalled is not recalled again', async () => {
  const reportId = await submitted(daysAgo(10))
  await loose(daysAgo(40))
  await pass()
  const rows = [181, 179].map((days) => ({
    id: randomUUID(),
    companyId: acme,
    userId: owner.id,
    kind: 'report-approved',
    reportId,
    createdAt: daysAgo(days),
  }))
  await superDb.insert(notice).values(rows)
  await pass()
  expect((await told()).map(({ kind }) => kind).sort()).toEqual([
    'approval-waiting',
    'expense-waiting',
    'report-approved',
  ])

  await superDb.update(notice).set({ createdAt: NOW }).where(eq(notice.companyId, acme))
  const later = new Date(NOW.getTime() + 181 * DAY_MS)
  await pass(later)
  await pass(later)
  expect(await told()).toEqual([])
})

test('a company whose reminders fail does not hold up the others', async () => {
  const broken = (await seedCompany(superDb)).id
  await seedMember(superDb, broken, owner.id, ['employee'])
  await seedReport(superDb, broken, owner.id, { state: 'submitted', expenses: [{}] })
  await superDb
    .update(report)
    .set({ submittedAt: daysAgo(10) })
    .where(eq(report.companyId, broken))
  await superDb.delete(companySettings).where(eq(companySettings.companyId, broken))
  await submitted(daysAgo(10))
  await expect(pass()).rejects.toThrow('The settings of the company were not found')
  expect(await told()).toHaveLength(1)
  await superDb.insert(companySettings).values({ companyId: broken, country: 'CH', currency: 'CHF', locale: 'en' })
})
