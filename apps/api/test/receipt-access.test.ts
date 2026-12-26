import { randomUUID } from 'node:crypto'
import type { ReportState, Role } from '@reimbear/core'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Member } from '../src/auth/guard.ts'
import { createDb, type Db } from '../src/db/client.ts'
import { expense, report, reportSubmission } from '../src/db/expense-schema.ts'
import type { viewOf } from '../src/reports/access.ts'
import { seedApproval, seedExpense, seedManager, seedReport } from './support/expenses.ts'
import { seedCompany, seedMember, seedPerson, seedSession } from './support/identity.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { photo, type Someone, sendReceipt } from './support/receipts.ts'
import { startTestServer } from './support/server.ts'

/** Who may read a report as it is now, in place of the rule of the reports, for a test that says so. */
const rule = vi.hoisted(() => ({ instead: null as null | ((member: Member, report: { id: string }) => boolean) }))
vi.mock('../src/reports/access.ts', async (importOriginal) => {
  const real = await importOriginal<{ viewOf: typeof viewOf }>()
  const asked: typeof viewOf = async (tx, deps, member, row, known) => {
    if (!rule.instead) return await real.viewOf(tx, deps, member, row, known)
    return rule.instead(member, row) ? { as: 'now' } : null
  }
  return { ...real, viewOf: asked }
})

const PEOPLE = {
  owner: ['employee'],
  approver: ['manager'],
  accountant: ['accountant'],
  admin: ['admin'],
  colleague: ['employee'],
  otherManager: ['manager'],
} as const satisfies Record<string, Role[]>
type Name = keyof typeof PEOPLE | 'stranger'

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
let company: string
let people: Record<Name, Someone>

async function person(name: string, roles: Role[], companyId: string): Promise<Someone> {
  const { id } = await seedPerson(superDb, { email: `${name}@acme.test` })
  await seedMember(superDb, companyId, id, roles)
  return { id, company: companyId, cookie: (await seedSession(superDb, id, 'password+totp')).cookie }
}

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  company = (await seedCompany(superDb)).id
  const seeded = await Promise.all(
    Object.entries(PEOPLE).map(async ([name, roles]) => [name, await person(name, [...roles], company)] as const),
  )
  const stranger = await person('stranger', ['admin', 'accountant', 'manager'], (await seedCompany(superDb)).id)
  people = { ...(Object.fromEntries(seeded) as Record<keyof typeof PEOPLE, Someone>), stranger }
  await seedManager(superDb, company, people.owner.id, people.approver.id)
  server = await startTestServer(database)
})

afterAll(async () => {
  await server?.stop()
  await superDb?.$client.end()
  await database?.drop()
})

beforeEach(() => {
  rule.instead = null
})

/** A receipt of the owner, in the expense of a report in this state. */
async function receiptIn(state: ReportState | null): Promise<{ id: string; reportId: string }> {
  const { id, answer } = await sendReceipt(server.call, people.owner, await photo())
  expect(answer.statusCode).toBe(201)
  if (state === null) return { id, reportId: '' }
  const { id: reportId } = await seedReport(superDb, company, people.owner.id, { state, expenses: [{ receiptId: id }] })
  return { id, reportId }
}

/** Who gets the receipt and its original. Whoever does not is told that it does not exist, and nothing else. */
async function readersOf(id: string): Promise<Name[]> {
  const readers: Name[] = []
  for (const [name, someone] of Object.entries(people) as [Name, Someone][]) {
    const answers = await Promise.all(
      [id, `${id}/original`].map((path) => server.call('GET', `/api/receipts/${path}`, someone)),
    )
    const statuses = new Set(answers.map((answer) => answer.statusCode))
    expect(statuses.size).toBe(1)
    if (statuses.has(200)) readers.push(name)
    else expect(answers.map((answer) => answer.json())).toEqual([{ code: 'NOT_FOUND' }, { code: 'NOT_FOUND' }])
  }
  return readers.sort()
}

test('a receipt is seen by its owner, its approver and an accountant, and by nobody else', async () => {
  const { id } = await receiptIn('submitted')
  expect(await readersOf(id)).toEqual(['accountant', 'approver', 'owner'])
})

test('a receipt in no report, or in a draft, is seen by its owner alone', async () => {
  for (const state of [null, 'draft'] as const) expect(await readersOf((await receiptIn(state)).id)).toEqual(['owner'])
})

test('a submitted receipt is never seen by a colleague, an administrator or another company', async () => {
  const readers = await readersOf((await receiptIn('submitted')).id)
  expect(readers).toContain('owner')
  for (const name of ['admin', 'colleague', 'otherManager', 'stranger']) expect(readers).not.toContain(name)
})

describe('whoever may read a report', () => {
  const only = (reportId: string, ...names: Name[]) => {
    rule.instead = (member, row) => row.id === reportId && names.some((name) => people[name].id === member.userId)
  }

  test('sees its receipts, and not those of another report', async () => {
    const [read, other] = [await receiptIn('approved'), await receiptIn('approved')]
    only(read.reportId, 'approver', 'accountant')
    expect(await readersOf(read.id)).toEqual(['accountant', 'approver', 'owner'])
    expect(await readersOf(other.id)).toEqual(['owner'])
  })

  test('sees a receipt that is in several reports through any of them', async () => {
    const { id } = await receiptIn('submitted')
    const second = await seedReport(superDb, company, people.owner.id, {
      state: 'submitted',
      expenses: [{ receiptId: id }],
    })
    only(second.id, 'approver')
    expect(await readersOf(id)).toEqual(['approver', 'owner'])
  })
})

describe('whoever decided on an earlier round', () => {
  /** Keeps what a round sent, as the submission of a report does, and moves the report on. */
  async function send(reportId: string, round: number, receiptId: string, more: object = {}): Promise<void> {
    await superDb.update(expense).set({ lockedAt: new Date() }).where(eq(expense.reportId, reportId))
    const content = { title: 'Trip', expenses: [{ row: { receiptId }, ...more }] }
    const submission = { companyId: company, reportId, round, total: 4650, content, sha256: Buffer.alloc(32) }
    await superDb.insert(reportSubmission).values(submission)
    await superDb.update(report).set({ state: 'submitted', total: 4650 }).where(eq(report.id, reportId))
  }

  async function sendBack(reportId: string, round: number, name: Name): Promise<void> {
    const actorId = people[name].id
    const decision = { decision: 'correction', reason: 'The receipt cannot be read' } as const
    await seedApproval(superDb, { companyId: company, reportId, level: 1, round, actorId, ...decision })
    await superDb
      .update(report)
      .set({ state: 'draft', round: round + 1 })
      .where(eq(report.id, reportId))
  }

  test('sees the receipts of that round, and none that was added since, whatever becomes of the report', async () => {
    const [sent, joined, replaced] = [await receiptIn(null), await receiptIn(null), await receiptIn(null)]
    const { id: reportId, expenseIds } = await seedReport(superDb, company, people.owner.id, {
      state: 'draft',
      expenses: [{ receiptId: sent.id }],
    })
    expect(await readersOf(sent.id)).toEqual(['owner'])
    await send(reportId, 1, sent.id)
    await sendBack(reportId, 1, 'approver')

    await seedExpense(superDb, company, people.owner.id, { reportId, receiptId: joined.id })
    expect(await readersOf(sent.id)).toEqual(['approver', 'owner'])
    expect(await readersOf(joined.id)).toEqual(['owner'])

    // The owner replaced it: whoever decided still sees what was sent.
    await superDb
      .update(expense)
      .set({ receiptId: replaced.id })
      .where(eq(expense.id, expenseIds[0] ?? ''))
    expect(await readersOf(sent.id)).toEqual(['approver', 'owner'])

    // Sent again, to somebody else. The first approver keeps their round and learns nothing of the second.
    await seedManager(superDb, company, people.owner.id, people.otherManager.id)
    try {
      await send(reportId, 2, replaced.id, { merchant: joined.id })
      expect(await readersOf(sent.id)).toEqual(['approver', 'owner'])
      expect(await readersOf(replaced.id)).toEqual(['accountant', 'otherManager', 'owner'])
      expect(await readersOf(joined.id)).toEqual(['accountant', 'otherManager', 'owner'])

      // Returned a second time: each sees their own round, and only what is named there as a receipt.
      await sendBack(reportId, 2, 'otherManager')
      expect(await readersOf(sent.id)).toEqual(['approver', 'owner'])
      expect(await readersOf(replaced.id)).toEqual(['otherManager', 'owner'])
      expect(await readersOf(joined.id)).toEqual(['owner'])
    } finally {
      await seedManager(superDb, company, people.owner.id, people.approver.id)
    }
  })
})

test('nobody sees a receipt that does not exist', async () => {
  rule.instead = () => true
  expect(await readersOf(randomUUID())).toEqual([])
})
