import { createHash } from 'node:crypto'
import { NO_FACTS, type ReportAction, type Role } from '@reimbear/core'
import type { ReceiptFields } from '@reimbear/reading'
import { eq, sql } from 'drizzle-orm'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { canonicalJson } from '../src/audit/canonical-json.ts'
import type { Member } from '../src/auth/guard.ts'
import { reading } from '../src/db/accounting-schema.ts'
import { createDb, type Db, type Tx } from '../src/db/client.ts'
import {
  expense,
  expenseLine,
  project,
  receipt,
  report,
  reportComment,
  reportStep,
  reportSubmission,
  ruleFinding,
} from '../src/db/expense-schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import type { Deps } from '../src/deps.ts'
import { canReadReport } from '../src/reports/access.ts'
import { moveReport } from '../src/reports/engine.ts'
import { bookedLines, loadReport, sentContent } from '../src/reports/load.ts'
import type { Actor, FullReport } from '../src/reports/shapes.ts'
import { type ExpenseInput, seedCategory, seedExpense, seedManager, seedReport } from './support/expenses.ts'
import { insertCompany, insertMember, insertPerson } from './support/identity-rows.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { startTestServer } from './support/server.ts'

let database: TestDatabase
let superDb: Db
let deps: Deps
let stop: () => Promise<void>

beforeAll(async () => {
  database = await createTestDatabase()
  superDb = createDb(database.superuserUrl)
  ;({ deps, stop } = await startTestServer(database))
})

afterAll(async () => {
  await stop?.()
  await superDb?.$client.end()
  await database?.drop()
})

const ROLES = {
  /** Makes the reports. Marc is her manager. */
  olga: ['employee'],
  marc: ['manager'],
  nina: ['manager'],
  alan: ['accountant'],
  adam: ['admin'],
  eli: ['employee'],
  /** Decided once, in place of Marc, and decides nothing now. */
  sara: ['manager'],
} as const satisfies Record<string, Role[]>
type Name = keyof typeof ROLES
const NAMES = Object.keys(ROLES) as Name[]

let company: string
let people: Record<Name, Member>

beforeEach(async () => {
  company = await insertCompany(superDb, 'Acme')
  const joined: [Name, Member][] = []
  for (const name of NAMES) {
    const { id } = await insertPerson(superDb, name)
    const roles: Role[] = [...ROLES[name]]
    const memberId = await insertMember(superDb, company, id, roles)
    joined.push([name, { userId: id, companyId: company, memberId, roles, sessionId: '' }])
  }
  people = Object.fromEntries(joined) as Record<Name, Member>
  await seedManager(superDb, company, people.olga.userId, people.marc.userId)
})

const inCompany = <T>(fn: (tx: Tx) => Promise<T>) => withCompany(deps.db, company, fn)
const load = (name: Name, id: string) => inCompany((tx) => loadReport(tx, deps, people[name], id))

async function rowOf(id: string) {
  const [row] = await superDb.select().from(report).where(eq(report.id, id))
  if (!row) throw new Error('The report was not found')
  return row
}

/** Submits a draft as the routes do: what is sent is kept, then the report moves. */
const submit = (id: string) => inCompany((tx) => submitIn(tx, id))

async function submitIn(tx: Tx, id: string): Promise<void> {
  const now = await loadReport(tx, deps, people.olga, id)
  const total = now.expenses.reduce((sum, { row }) => sum + (row.companyAmount ?? 0), 0)
  const receipts = await tx.select({ id: receipt.id, sha256: receipt.sha256 }).from(receipt)
  const content = sentContent(now, new Map(receipts.map((each) => [each.id, each.sha256])))
  const sha256 = createHash('sha256').update(canonicalJson(content)).digest()
  await tx.update(expense).set({ lockedAt: new Date() }).where(eq(expense.reportId, id))
  await tx
    .insert(reportSubmission)
    .values({ companyId: company, reportId: id, round: now.row.round, total, content, sha256 })
  const by: Actor = { as: 'owner', userId: people.olga.userId }
  await moveReport(tx, deps, {
    companyId: company,
    reportId: id,
    action: 'submit',
    by,
    totals: { total, paidOut: total },
  })
}

const move = (id: string, action: ReportAction, by: Actor, reason?: string) =>
  inCompany((tx) =>
    moveReport(tx, deps, { companyId: company, reportId: id, action, by, ...(reason === undefined ? {} : { reason }) }),
  )
const asApprover = (name: Name): Actor => ({ as: 'approver', userId: people[name].userId, actingFor: null })
const draftWith = (expenses: ExpenseInput[]) =>
  seedReport(superDb, company, people.olga.userId, { state: 'draft', expenses })

/** What each person gets: the report as it is, the round that they see as it was sent, or nothing. */
async function readers(id: string): Promise<Record<Name, 'now' | number | null>> {
  const row = await rowOf(id)
  const seen: [Name, 'now' | number | null][] = []
  for (const name of NAMES) {
    const loaded: FullReport | null = await load(name, id).catch((error) => {
      expect(error).toMatchObject({ statusCode: 404, code: 'NOT_FOUND' })
      return null
    })
    const view = loaded && (loaded.asSentInRound ?? 'now')
    // Whoever sees an earlier round may not read the report itself.
    expect(await inCompany((tx) => canReadReport(tx, deps, people[name], row)), name).toBe(view === 'now')
    seen.push([name, view])
  }
  return Object.fromEntries(seen) as Record<Name, 'now' | number | null>
}

const nobody = { olga: null, marc: null, nina: null, alan: null, adam: null, eli: null, sara: null }

describe('who reads a report', () => {
  test('a draft: its owner', async () => {
    const { id } = await draftWith([{}])
    expect(await readers(id)).toEqual({ ...nobody, olga: 'now' })
  })

  test('a submitted report: also its approver and accounting', async () => {
    const { id } = await draftWith([{}])
    await submit(id)
    expect(await readers(id)).toEqual({ ...nobody, olga: 'now', marc: 'now', alan: 'now' })
  })

  test('a report returned and changed since: its owner, and whoever decided sees what was sent', async () => {
    const { id } = await draftWith([{}])
    await submit(id)
    await move(id, 'refuse', asApprover('marc'), 'No.')
    await superDb.update(report).set({ title: 'Changed' }).where(eq(report.id, id))
    expect(await readers(id)).toEqual({ ...nobody, olga: 'now', marc: 1 })
  })

  test('one submitted again: its owner, its approver of now, accounting, and the round of whoever decided', async () => {
    const { id } = await draftWith([{}])
    await seedManager(superDb, company, people.olga.userId, people.sara.userId)
    await submit(id)
    await move(id, 'refuse', asApprover('sara'), 'No.')
    expect(await readers(id)).toEqual({ ...nobody, olga: 'now', sara: 1 })
    await seedManager(superDb, company, people.olga.userId, people.marc.userId)
    await submit(id)
    expect(await readers(id)).toEqual({ ...nobody, olga: 'now', marc: 'now', alan: 'now', sara: 1 })
    // Withdrawn, it is a draft again: Marc decided nothing, and Sara sees the round on which she decided.
    await move(id, 'withdraw', { as: 'owner', userId: people.olga.userId })
    expect(await readers(id)).toEqual({ ...nobody, olga: 'now', sara: 1 })
  })

  test('one that someone else approved in a later round: the first one still sees their own round', async () => {
    const { id } = await draftWith([{}])
    await submit(id)
    await move(id, 'ask-correction', asApprover('marc'), 'Which client?')
    await seedManager(superDb, company, people.olga.userId, people.nina.userId)
    await superDb.update(report).set({ title: 'Changed' }).where(eq(report.id, id))
    await submit(id)
    await move(id, 'approve', asApprover('nina'))
    expect(await readers(id)).toEqual({ ...nobody, olga: 'now', nina: 'now', alan: 'now', marc: 1 })
    const shown = await load('marc', id)
    // Where the report stands since is told as little as what changed: that round ended with a draft.
    expect(shown.row).toMatchObject({ round: 1, state: 'draft', level: 1, approvedAt: null })
    expect(shown.row.title).not.toBe('Changed')
    expect(shown.steps.map(({ action }) => action)).toEqual(['create', 'submit', 'ask-correction'])
    expect(shown.approvals).toHaveLength(1)
  })

  test.each(['approved', 'reviewed', 'exported', 'reimbursed'] as const)(
    'one that is %s: its owner, whoever approved it and accounting',
    async (state) => {
      const { id } = await seedReport(superDb, company, people.olga.userId, { state, expenses: [{}] })
      expect(await readers(id)).toEqual({ ...nobody, olga: 'now', marc: 'now', alan: 'now' })
    },
  )

  test('nobody in another company, whatever they are there', async () => {
    const { id } = await draftWith([{}])
    const bravo = await insertCompany(superDb, 'Bravo')
    const olga: Member = { ...people.olga, companyId: bravo, roles: ['employee', 'manager', 'accountant', 'admin'] }
    await expect(withCompany(deps.db, bravo, (tx) => loadReport(tx, deps, olga, id))).rejects.toMatchObject({
      statusCode: 404,
    })
  })
})

const fields = { merchant: { value: 'Café du Port' } } as unknown as ReceiptFields

/** A receipt of Olga that was read, for an expense. */
async function seedReading(receiptId: string): Promise<{ receiptId: string; readingId: string }> {
  await superDb.insert(receipt).values({
    id: receiptId,
    companyId: company,
    ownerId: people.olga.userId,
    originalName: 'lunch.jpg',
    mediaType: 'image/jpeg',
    byteSize: 3,
    sha256: createHash('sha256').update('lunch').digest(),
    objectKey: receiptId,
  })
  const readingId = crypto.randomUUID()
  await superDb
    .insert(reading)
    .values({ id: readingId, companyId: company, receiptId, state: 'done', provider: 'anthropic', fields })
  return { receiptId, readingId }
}

describe('what a report holds', () => {
  test('each expense with what belongs to it, in the order of their days', async () => {
    const read = await seedReading(crypto.randomUUID())
    const { id, expenseIds } = await draftWith([
      { spentOn: '2026-12-03', country: 'US', currency: 'USD', taxes: [{ label: 'Tax', rate: 888, amount: 380 }] },
      { spentOn: '2026-12-02', kind: 'mileage', merchant: null, tripMetres: 62_000 },
      { spentOn: '2026-12-01', ...read, lines: [{ gross: 4000 }, { gross: 650, vatRate: 0, vat: 0 }] },
    ])
    const [abroad = '', driven = '', lunch = ''] = expenseIds
    const rule = { kind: 'limit', category: 'meals', max: 4000, currency: 'CHF', level: 'warn' }
    const detail = { fields: [{ field: 'merchant', read: null, sent: 'Café du Port' }] }
    await superDb.insert(ruleFinding).values([
      { companyId: company, expenseId: lunch, round: 1, kind: 'limit', level: 'warn', rule, explanation: 'Two people' },
      { companyId: company, expenseId: abroad, round: 1, kind: 'typed-by-hand', level: 'warn', detail },
      { companyId: company, expenseId: driven, round: 1, kind: 'new-vehicle', level: 'warn' },
      { companyId: company, expenseId: lunch, round: 2, kind: 'duplicate', level: 'warn' },
    ])
    await superDb.insert(reportComment).values([
      { companyId: company, reportId: id, authorId: people.olga.userId, body: 'Second', createdAt: new Date(2000) },
      { companyId: company, reportId: id, authorId: people.olga.userId, body: 'First', createdAt: new Date(1000) },
    ])
    const loaded = await load('olga', id)

    expect(loaded.row).toEqual(await rowOf(id))
    expect(loaded.asSentInRound).toBeNull()
    expect(loaded.expenses.map(({ row }) => row.id)).toEqual([lunch, driven, abroad])
    expect(loaded.steps.map(({ action }) => action)).toEqual(['create'])
    expect(loaded.approvals).toEqual([])
    expect(loaded.comments.map(({ body }) => body)).toEqual(['First', 'Second'])

    const [first, second, third] = loaded.expenses
    expect(first?.lines.map(({ position, gross }) => [position, gross])).toEqual([
      [1, 4000],
      [2, 650],
    ])
    expect(first).toMatchObject({ taxes: [], trip: null, reading: fields })
    expect(first?.findings).toEqual([
      { kind: 'limit', level: 'warn', rule, otherExpenseId: null, explanation: 'Two people' },
    ])
    expect(second).toMatchObject({ trip: { metres: 62_000, toPlace: 'Lausanne' }, reading: null })
    expect(second?.findings).toMatchObject([{ kind: 'new-vehicle', rule: null }])
    expect(third).toMatchObject({
      trip: null,
      findings: [{ kind: 'typed-by-hand', detail }],
      taxes: [{ label: 'Tax', rate: 888, amount: 380 }],
    })
  })

  test('nothing of another company that has the same ids', async () => {
    const { id, expenseIds } = await draftWith([{}])
    const [expenseId = ''] = expenseIds
    const before = await load('olga', id)
    const bravo = await insertCompany(superDb, 'Bravo')
    await insertMember(superDb, bravo, people.olga.userId, ['employee'])
    const ownerId = people.olga.userId
    await superDb.insert(report).values({ id, companyId: bravo, ownerId, number: 1, title: 'B', currency: 'CHF' })
    await seedExpense(superDb, bravo, ownerId, { id: expenseId, reportId: id, amount: 999, tripMetres: 5 })
    expect(await load('olga', id)).toEqual(before)
  })

  test('an earlier round, as it was sent and nothing of what followed', async () => {
    const read = await seedReading(crypto.randomUUID())
    const { id, expenseIds } = await draftWith([
      { ...read, spentOn: '2026-12-01' },
      { spentOn: '2026-12-02', kind: 'mileage', merchant: null, tripMetres: 62_000 },
    ])
    const [lunch = '', driven = ''] = expenseIds
    await superDb
      .insert(ruleFinding)
      .values({ companyId: company, expenseId: lunch, round: 1, kind: 'duplicate', level: 'warn', explanation: 'No' })
    await submit(id)
    const comment = { companyId: company, reportId: id, authorId: people.olga.userId }
    await superDb.insert(reportComment).values({ ...comment, body: 'Sent with the lunch', expenseId: lunch })
    await superDb.insert(reportComment).values({ ...comment, body: 'Sent with it all' })
    const sent = await load('marc', id)
    expect(sent.asSentInRound).toBeNull()
    await move(id, 'ask-correction', asApprover('marc'), 'Which client?')

    // The owner changes everything, and is refused a second time by somebody else.
    await superDb.update(report).set({ title: 'New title' }).where(eq(report.id, id))
    await superDb.update(expense).set({ merchant: 'New merchant', amount: 5000 }).where(eq(expense.id, lunch))
    await superDb.update(expense).set({ reportId: null }).where(eq(expense.id, driven))
    const added = await seedExpense(superDb, company, people.olga.userId, { reportId: id, merchant: 'Added' })
    await superDb.insert(reportComment).values([
      { ...comment, body: 'About the lunch', expenseId: lunch },
      { ...comment, body: 'About the new one', expenseId: added },
      { ...comment, body: 'About it all' },
    ])
    await seedManager(superDb, company, people.olga.userId, people.nina.userId)
    await submit(id)
    await superDb
      .insert(reportComment)
      .values({ ...comment, authorId: people.nina.userId, body: 'About the second round', expenseId: lunch })
    await move(id, 'refuse', asApprover('nina'), 'Still no.')
    await superDb.insert(reportComment).values({ ...comment, body: 'About the third round' })

    const shown = await load('marc', id)
    expect(shown.asSentInRound).toBe(1)
    expect(shown.expenses).toEqual(sent.expenses.map((each) => ({ ...each, row: { ...each.row, lockedAt: null } })))
    expect(shown.row).toMatchObject({ id, state: 'draft', title: sent.row.title, total: 9300, round: 1 })
    expect(shown.row.submittedAt).toBeInstanceOf(Date)
    expect(shown.steps.map(({ action }) => action)).toEqual(['create', 'submit', 'ask-correction'])
    expect(shown.approvals).toMatchObject([{ round: 1, actorId: people.marc.userId, reason: 'Which client?' }])
    expect(shown.comments).toEqual(sent.comments)
    expect(shown.comments.map(({ body }) => body)).toEqual(['Sent with the lunch', 'Sent with it all'])
    expect(JSON.stringify(shown)).not.toMatch(/New|Added|Still no|About/)

    expect((await load('nina', id)).row).toMatchObject({ title: 'New title', round: 2 })
    expect((await load('nina', id)).expenses.map(({ row }) => row.merchant)).toEqual(['New merchant', 'Added'])
    const upToTheSecond = (await load('nina', id)).comments.map(({ body }) => body)
    expect(upToTheSecond).toContain('About the second round')
    expect(upToTheSecond).not.toContain('About the third round')
  })

  test('an earlier round that was sent before there was a policy says nothing for it', async () => {
    const { id } = await draftWith([{ city: 'Paris', nights: 2 }])
    await submit(id)
    await superDb.transaction(async (tx) => {
      // A submission never changes. This one gets the content that version 1.0 wrote.
      await tx.execute(sql`set local session_replication_role = 'replica'`)
      await tx.execute(sql`update app.report_submission set content = jsonb_set(content, '{expenses,0,row}',
        (content #> '{expenses,0,row}') - ${sql.param(Object.keys(NO_FACTS))}::text[]) where report_id = ${id}`)
    })
    await move(id, 'refuse', asApprover('marc'), 'Which client?')
    const shown = await load('marc', id)
    expect(shown.asSentInRound).toBe(1)
    expect(shown.expenses[0]?.row).toMatchObject({ ...NO_FACTS, merchant: 'Café du Port' })
    expect((await load('olga', id)).expenses[0]?.row).toMatchObject({ city: 'Paris', nights: 2 })
  })

  test('what is sent names each receipt by its SHA-256, and is stored as it is hashed', async () => {
    const read = await seedReading(crypto.randomUUID())
    const { id } = await draftWith([{ ...read, spentOn: '2026-12-01' }, { spentOn: '2026-12-02' }])
    await submit(id)
    const [kept] = await superDb.select().from(reportSubmission).where(eq(reportSubmission.reportId, id))
    const lunch = createHash('sha256').update('lunch').digest('hex')
    expect(kept?.content).toMatchObject({ expenses: [{ receiptSha256: lunch }, { receiptSha256: null }] })
    expect(createHash('sha256').update(canonicalJson(kept?.content)).digest()).toEqual(kept?.sha256)
    const now = await load('olga', id)
    expect(() => sentContent(now, new Map())).toThrow('The receipt of an expense was not found')
  })
})

test('a report that is created and sent in one transaction has its steps in that order, 40 times', async () => {
  for (let round = 0; round < 40; round++) {
    const id = crypto.randomUUID()
    const ownerId = people.olga.userId
    await inCompany(async (tx) => {
      await tx
        .insert(report)
        .values({ id, companyId: company, ownerId, number: round + 1, title: 'Lunch', currency: 'CHF' })
      await tx
        .insert(reportStep)
        .values({ companyId: company, reportId: id, round: 1, action: 'create', toState: 'draft', actorId: ownerId })
      await submitIn(tx, id)
    })
    const { steps } = await load('olga', id)
    expect(steps.map(({ action }) => action)).toEqual(['create', 'submit'])
  }
})

test('steps that have the same time come in the order of what they did', async () => {
  const at = new Date()
  for (let round = 0; round < 20; round++) {
    const { id } = await draftWith([])
    const step = { companyId: company, reportId: id, actorId: people.olga.userId, at }
    await superDb.delete(reportStep).where(eq(reportStep.reportId, id))
    await superDb.insert(reportStep).values([
      { ...step, round: 2, action: 'submit', fromState: 'draft', toState: 'submitted' },
      { ...step, round: 1, action: 'withdraw', fromState: 'submitted', toState: 'draft' },
      { ...step, round: 1, action: 'create', toState: 'draft' },
    ])
    // Only the steps up to the round of the report are shown.
    expect((await load('olga', id)).steps.map(({ action }) => action)).toEqual(['create', 'withdraw'])
  }
})

describe('a report that its owner takes back while someone loads it', () => {
  /** Runs `meanwhile` just before the query of this number that `tx` makes, and until it ends or waits for a lock. */
  async function interrupt<T>(tx: Tx, before: number, meanwhile: () => Promise<unknown>, fn: () => Promise<T>) {
    const send = pg.Client.prototype.query as (...args: unknown[]) => Promise<unknown>
    const spy = vi.spyOn(pg.Client.prototype, 'query')
    let reader: unknown
    let queries = 0
    let change: Promise<unknown> = Promise.resolve()
    spy.mockImplementation(function (this: unknown, ...args: unknown[]) {
      reader ??= this
      if (this !== reader || ++queries !== before + 1) return send.apply(this, args)
      let ended = false
      change = meanwhile().finally(() => {
        ended = true
      })
      const settled = vi.waitFor(
        async () => {
          const { rows } = await superDb.$client.query(
            `select from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
          )
          expect(ended || rows.length > 0).toBe(true)
        },
        { timeout: 5_000, interval: 10 },
      )
      return settled.then(() => send.apply(this, args))
    } as never)
    try {
      // The first query says which connection is that of `tx`.
      await tx.execute(sql`select 1`)
      const result = await fn()
      expect(queries).toBeGreaterThan(before)
      return { result, change }
    } finally {
      spy.mockRestore()
    }
  }

  test.each([2, 3, 4, 5, 6])('before query %i: what was sent, and nothing of the draft', async (before) => {
    const { id, expenseIds } = await draftWith([{ merchant: 'As it was sent' }])
    await submit(id)
    const takeBack = async () => {
      await move(id, 'withdraw', { as: 'owner', userId: people.olga.userId })
      await superDb
        .update(expense)
        .set({ merchant: 'Being changed' })
        .where(eq(expense.id, expenseIds[0] ?? ''))
    }
    const { result, change } = await inCompany((tx) =>
      interrupt(tx, before, takeBack, () => loadReport(tx, deps, people.marc, id)),
    )
    expect(result).toMatchObject({ row: { state: 'submitted', round: 1 }, asSentInRound: null })
    expect(result.expenses.map(({ row }) => row.merchant)).toEqual(['As it was sent'])
    await change
    expect((await load('olga', id)).expenses.map(({ row }) => row.merchant)).toEqual(['Being changed'])
    await expect(load('marc', id)).rejects.toMatchObject({ statusCode: 404 })
  })
})

describe('the number of queries', () => {
  /** Counts what `fn` sends inside its transaction. */
  async function queriesOf(fn: (tx: Tx) => Promise<unknown>): Promise<number> {
    return inCompany(async (tx) => {
      const query = vi.spyOn(pg.Client.prototype, 'query')
      try {
        await fn(tx)
        return query.mock.calls.length
      } finally {
        query.mockRestore()
      }
    })
  }

  test('of a report of 200 expenses is at most eight, whoever reads it', async () => {
    const categoryId = await seedCategory(superDb, company)
    const { id } = await draftWith(Array.from({ length: 200 }, () => ({ categoryId })))
    const count = (name: Name) => queriesOf((tx) => loadReport(tx, deps, people[name], id))
    expect(await count('olga')).toBeLessThanOrEqual(8)
    await submit(id)
    expect((await load('alan', id)).expenses).toHaveLength(200)
    expect(await count('olga')).toBeLessThanOrEqual(8)
    expect(await count('alan')).toBeLessThanOrEqual(8)
    expect((await load('marc', id)).expenses).toHaveLength(200)
    expect(await count('marc')).toBeLessThanOrEqual(8)
    await move(id, 'refuse', asApprover('marc'), 'No.')
    expect(await count('marc')).toBeLessThanOrEqual(8)
  }, 60_000)
})

describe('the booked lines', () => {
  const booked = (ids: string[]) => inCompany((tx) => bookedLines(tx, ids))

  test('are those of the review, in the currency of the company', async () => {
    const projectId = crypto.randomUUID()
    await superDb.insert(project).values({ id: projectId, companyId: company, name: 'Harbour' })
    const { id, expenseIds } = await seedReport(superDb, company, people.olga.userId, {
      state: 'reviewed',
      expenses: [
        { spentOn: '2026-12-02', kind: 'mileage', merchant: null, tripMetres: 62_000 },
        {
          spentOn: '2026-12-01',
          merchant: 'カフェ',
          merchantLatin: 'Kafe',
          projectId,
          country: 'JP',
          currency: 'JPY',
          amount: 10_000,
          companyAmount: 5_000,
          lines: [
            { gross: 8_000, vat: 800, vatRate: 1000 },
            { gross: 2_000, vat: 0, vatRate: 0 },
          ],
        },
      ],
    })
    const [driven, coffee] = expenseIds
    // Late in the evening in Greenwich, the next day in Switzerland.
    await superDb
      .update(report)
      .set({ reviewedAt: new Date('2026-12-30T23:30:00Z') })
      .where(eq(report.id, id))
    // What the lines and the category say now plays no part any more.
    const accounts = {
      account: '5820',
      accountName: 'Travel and meals',
      vatAccount: '1171',
      vatAccountName: 'Recoverable VAT',
    }
    const whole = { reportId: id, ownerId: people.olga.userId, ownerName: 'olga', reviewedOn: '2026-12-31' }
    expect(await booked([id])).toEqual([
      {
        ...whole,
        expenseId: coffee,
        spentOn: '2026-12-01',
        text: 'Kafe',
        receiptId: null,
        project: 'Harbour',
        original: { amount: 10_000, currency: 'JPY' },
        lines: [
          { vatRate: 1000, gross: 4_000, vat: 400, recoverable: 400, ...accounts },
          { vatRate: 0, gross: 1_000, vat: 0, recoverable: 0, ...accounts },
        ],
      },
      {
        ...whole,
        expenseId: driven,
        spentOn: '2026-12-02',
        text: 'Geneva - Lausanne',
        receiptId: null,
        project: null,
        original: null,
        lines: [{ vatRate: 810, gross: 4650, vat: 348, recoverable: 348, ...accounts }],
      },
    ])
  })

  test('of a reversal are negative, and are named as what they take back', async () => {
    const ownerId = people.olga.userId
    const { id, expenseIds } = await seedReport(superDb, company, ownerId, {
      state: 'reviewed',
      expenses: [{ kind: 'mileage', merchant: null, tripMetres: 62_000 }],
    })
    const reversal = crypto.randomUUID()
    await superDb.transaction(async (tx) => {
      const owned = { companyId: company, ownerId, currency: 'CHF' }
      await tx.insert(report).values({
        ...owned,
        id: reversal,
        number: 99,
        title: 'Reversal',
        state: 'reviewed',
        total: -4650,
        reviewedAt: new Date(),
        reversesId: id,
      })
      const [taken] = await tx
        .insert(expense)
        .values({
          ...owned,
          reportId: reversal,
          kind: 'reversal',
          spentOn: '2026-12-26',
          currencyDigits: 2,
          amount: -4650,
          companyAmount: -4650,
          reversesId: expenseIds[0] ?? null,
        })
        .returning()
      await tx.insert(expenseLine).values({
        companyId: company,
        expenseId: taken?.id ?? '',
        position: 1,
        vatRate: 810,
        gross: -4650,
        vat: -348,
        bookedGross: -4650,
        bookedVat: -348,
        bookedRecoverable: -348,
        bookedPercent: 100,
        bookedAccount: '5820',
        bookedAccountName: 'Travel and meals',
        bookedVatAccount: '1171',
        bookedVatAccountName: 'Recoverable VAT',
      })
    })
    expect(await booked([reversal])).toMatchObject([
      { text: 'Geneva - Lausanne', original: null, lines: [{ gross: -4650, vat: -348, recoverable: -348 }] },
    ])
  })

  test('have the name of the account where nothing else says what was bought', async () => {
    const { id } = await seedReport(superDb, company, people.olga.userId, {
      state: 'reviewed',
      expenses: [{ merchant: null }],
    })
    expect(await booked([id])).toMatchObject([{ text: 'Travel and meals' }])
  })

  test('of several reports come in the order of their numbers, and of none is none', async () => {
    const reports = []
    for (let count = 0; count < 3; count++) {
      reports.push(await seedReport(superDb, company, people.olga.userId, { state: 'reviewed', expenses: [{}] }))
    }
    const ids = reports.map(({ id }) => id)
    expect((await booked([...ids].reverse())).map(({ reportId }) => reportId)).toEqual(ids)
    expect(await booked([])).toEqual([])
  })

  test('do not exist before the review', async () => {
    const { id } = await seedReport(superDb, company, people.olga.userId, { state: 'approved', expenses: [{}] })
    await expect(booked([id])).rejects.toThrow('An expense is not booked')
  })
})
