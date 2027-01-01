import { createHash, randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { type ReportState, STATE_PAIRS } from '@reimbear/core'
import { EXPENSE_KINDS } from '@reimbear/reading'
import { eq, inArray, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createAuditLog } from '../src/audit/log.ts'
import { membership } from '../src/db/auth-schema.ts'
import { createDb, type Db, type Tx } from '../src/db/client.ts'
import { nextNumber } from '../src/db/counters.ts'
import * as expenseSchema from '../src/db/expense-schema.ts'
import { lockExpenses, lockReports } from '../src/db/locks.ts'
import { colleaguesOf } from '../src/db/people.ts'
import { auditEvent } from '../src/db/schema.ts'
import { recordSettingChange, settingChangeText } from '../src/db/setting-changes.ts'
import { withCompany } from '../src/db/with-company.ts'
import { errorCode } from '../src/error-code.ts'
import {
  declaredColumns,
  declaredTables,
  existingColumns,
  expectForeignRowsRefused,
  referencesInApp,
} from './support/app-catalog.ts'
import {
  type ExpenseInput,
  putOnWay,
  type SeededReport,
  seedApproval,
  seedCategory,
  seedExpense,
  seedManager,
  seedReport,
  seedSubmission,
  seedVehicle,
  seedWay,
} from './support/expenses.ts'
import { rightsOf } from './support/identity-catalog.ts'
import { insertCompany, insertMember, insertPerson, insertTwoCompanies } from './support/identity-rows.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { key as masterKey } from './valid-env.ts'

const {
  approval,
  category,
  counter,
  exchangeRate,
  expense,
  expenseLine,
  expenseTax,
  memberView,
  mileageTrip,
  personSettings,
  policy,
  policyAmount,
  receipt,
  report,
  ruleFinding,
  settingChange,
  team,
} = expenseSchema

const DECLARED = declaredTables(expenseSchema)
/** The tables that belong to a company, by their name in the schema `app`. */
const TABLES = DECLARED.filter((table) => table.schema === 'app').map((table) => table.name)

const STATES: readonly ReportState[] = ['draft', 'submitted', 'approved', 'reviewed', 'exported', 'reimbursed']

const denied = { cause: { code: '42501' } }
const refusedByReference = { cause: { code: '23503' } }
/** The refusal of `ON DELETE RESTRICT`. */
const refusedByRestrict = { cause: { code: '23001' } }
const refusedWith = (code: string) => ({ cause: { code } })

const audit = createAuditLog(masterKey)

let database: TestDatabase
let db: Db
let superDb: Db
/** Ada is a member of both companies, and Bob of B only. Carla is a member of A only. */
let A: string
let B: string
let ada: { id: string }
let bob: { id: string }
let carla: { id: string }

beforeAll(async () => {
  database = await createTestDatabase()
  db = createDb(database.appUrl)
  superDb = createDb(database.superuserUrl)
  ;({ A, B, ada, bob } = await insertTwoCompanies(superDb))
  carla = await insertPerson(superDb, 'Carla')
  await insertMember(superDb, A, carla.id, ['employee'])
})

afterAll(async () => {
  await Promise.all([db, superDb].map((handle) => handle?.$client.end()))
  await database?.drop()
})

const inA = <T>(change: (tx: Tx) => Promise<T>): Promise<T> => withCompany(db, A, change)

/** Resolves to what the change returns, with 'ok' or the code of its refusal. */
async function outcomeAndResult<T>(change: Promise<T>): Promise<{ outcome: string; result?: T }> {
  try {
    return { outcome: 'ok', result: await change }
  } catch (error) {
    return { outcome: errorCode(error) }
  }
}

/** Resolves to 'ok', or to the code of the refusal. */
const outcomeOf = async (change: Promise<unknown>): Promise<string> => (await outcomeAndResult(change)).outcome

async function seedReceipt(companyId: string, ownerId: string): Promise<string> {
  const id = randomUUID()
  await superDb.insert(receipt).values({
    id,
    companyId,
    ownerId,
    originalName: 'lunch.jpg',
    mediaType: 'image/jpeg',
    byteSize: 1,
    sha256: createHash('sha256').update(id).digest(),
    objectKey: id,
  })
  return id
}

/** A line that is booked already, so that only what a test looks at can be refused. */
const BOOKED = {
  bookedGross: 4650,
  bookedVat: 348,
  bookedRecoverable: 348,
  bookedPercent: 100,
  bookedAccount: '5820',
  bookedAccountName: 'Travel and meals',
  bookedVatAccount: '1171',
  bookedVatAccountName: 'Recoverable VAT',
} as const
/** An expense with a row in each table. */
const FULL: ExpenseInput = {
  lines: [BOOKED],
  taxes: [{ label: 'City tax', rate: null, amount: 100 }],
  tripMetres: 60_000,
}

/** An expense that was in no original, with what its columns need. */
const PURCHASE = { kind: 'purchase', currency: 'CHF', currencyDigits: 2, amount: 999, companyAmount: 999 } as const

const reportOf = async (id: string) => {
  const [row] = await superDb.select().from(report).where(eq(report.id, id))
  if (!row) throw new Error('The report is gone')
  return row
}

test('the declarations have the columns and types of the database, and the same columns may be null', async () => {
  expect(declaredColumns(DECLARED)).toEqual(await existingColumns(superDb, DECLARED))
})

// ---------------------------------------------------------------------------------------------------------------------
// Companies, people and rights
// ---------------------------------------------------------------------------------------------------------------------

/** Gives A a row in every table, with every reference set in at least one of them. */
async function fillCompany() {
  const original = await seedReport(superDb, A, ada.id, { state: 'reviewed', expenses: [FULL] })
  await inA((tx) => reverse(tx, original.id))
  const receiptId = await seedReceipt(A, ada.id)
  const projectId = randomUUID()
  const categoryId = await seedCategory(superDb, A)
  await superDb.insert(expenseSchema.project).values({ id: projectId, companyId: A, name: 'Bridge' })
  const inReport = await seedReport(superDb, A, ada.id, { state: 'draft', expenses: [{ receiptId, projectId }] })
  const [manager, substitute] = original.approverIds
  const ofReport = { companyId: A, reportId: original.id, round: 1 }
  const ofExpense = { companyId: A, expenseId: inReport.expenseIds[0] ?? '', round: 1 }
  const waiting = await seedReport(superDb, A, ada.id, { state: 'submitted', expenses: [{}] })
  await seedApproval(superDb, {
    companyId: A,
    reportId: waiting.id,
    level: 1,
    actorId: manager,
    actingForId: substitute,
  })
  const teamId = randomUUID()
  await superDb.insert(team).values({ id: teamId, companyId: A, name: 'Sales', managerId: manager })
  await superDb.insert(personSettings).values({
    companyId: A,
    userId: ada.id,
    teamId,
    managerId: manager,
    substituteId: substitute,
    substituteFrom: '2026-12-24',
    substituteUntil: '2026-12-31',
  })
  await superDb.insert(expenseSchema.accountingSettings).values({ companyId: A, secondApproverId: manager })
  await superDb.insert(expenseSchema.vatRate).values({ companyId: A, rate: 810, label: 'Own', fromDay: '2026-01-01' })
  await superDb.insert(settingChange).values({ companyId: A, actorId: ada.id, area: 'approval' })
  await superDb
    .insert(expenseSchema.expenseRule)
    .values({ companyId: A, kind: 'limit', categoryId, amount: 5000, level: 'warn' })
  await superDb.insert(policy).values({ companyId: A, mealsLevel: 'warn' })
  await superDb
    .insert(policyAmount)
    .values({ companyId: A, subject: 'limit', teamId, categoryId, unit: 'expense', amount: 9000 })
  await superDb.insert(expenseSchema.receiptPage).values({
    companyId: A,
    receiptId,
    page: 1,
    objectKey: randomUUID(),
    width: 1,
    height: 1,
    byteSize: 1,
  })
  await superDb
    .insert(expenseSchema.fileRemoval)
    .values({ companyId: A, objectKey: randomUUID(), reason: 'orphan', removeAfter: new Date() })
  await superDb.insert(expenseSchema.reportComment).values({ ...ofReport, authorId: ada.id, body: 'Thank you' })
  await superDb.insert(expenseSchema.ruleFinding).values({ ...ofExpense, kind: 'duplicate', level: 'warn' })
  await superDb
    .insert(expenseSchema.expenseChange)
    .values({ ...ofReport, ...ofExpense, actorId: manager, before: {}, after: {} })
  await superDb
    .insert(expenseSchema.mileageRate)
    .values({ companyId: A, vehicleKind: 'car', fromDay: '2026-01-01', perKm: '0.75' })
  await superDb.insert(expenseSchema.notice).values({ companyId: A, userId: ada.id, kind: 'report-approved' })
  await superDb
    .insert(expenseSchema.noticePreference)
    .values({ companyId: A, userId: ada.id, kind: 'report-approved', email: false })
  await superDb.insert(expenseSchema.mapsSettings).values({ companyId: A, setBy: ada.id })
  await superDb.insert(expenseSchema.mapsUse).values({ companyId: A, day: '2026-12-26', requests: 1 })
  const measured = await seedExpense(superDb, A, ada.id, { tripMetres: 60_000 })
  await putOnWay(superDb, measured, await seedWay(superDb, A, ada.id))
}

/** Rows that nothing refers to, of a person in a company, by the name of their table. */
async function seedLooseRows(companyId: string, ownerId: string): Promise<Record<string, string>> {
  const { id: reportId } = await seedReport(superDb, companyId, ownerId, { state: 'draft', expenses: [] })
  const projectId = randomUUID()
  await superDb.insert(expenseSchema.project).values({ id: projectId, companyId, name: `Loose ${projectId}` })
  const teamId = randomUUID()
  await superDb.insert(team).values({ id: teamId, companyId, name: `Loose ${teamId}` })
  return {
    'app.report': reportId,
    'app.expense': await seedExpense(superDb, companyId, ownerId, { lines: [] }),
    'app.receipt': await seedReceipt(companyId, ownerId),
    'app.vehicle': await seedVehicle(superDb, companyId, ownerId),
    'app.mileage_way': await seedWay(superDb, companyId, ownerId),
    'app.category': await seedCategory(superDb, companyId),
    'app.project': projectId,
    'app.team': teamId,
  }
}

describe('each table isolates companies, and a reference cannot cross them', () => {
  /** The references by constraint, each with the code of the refusal when a row of A names one of B. */
  let ofB: Record<string, string>
  let looseInA: Record<string, string>

  beforeAll(async () => {
    await fillCompany()
    looseInA = await seedLooseRows(A, ada.id)
    // Of the same person: only the company makes these rows someone else's.
    ofB = { ...(await seedLooseRows(B, ada.id)), 'auth.membership': bob.id }
  })

  test('a transaction of B sees no row of A, whatever the table', async () => {
    for (const table of TABLES) {
      const rowsOfA = sql`select from ${sql.identifier('app')}.${sql.identifier(table)} where company_id = ${A}`
      expect((await superDb.execute(rowsOfA)).rows.length, table).toBeGreaterThan(0)
      expect((await withCompany(db, B, (tx) => tx.execute(rowsOfA))).rows, table).toEqual([])
    }
  })

  test('every reference holds the company', async () => {
    const references = await referencesInApp(superDb)
    expect(references.length).toBeGreaterThan(30)
    const simple = references.filter(
      ({ columns, parentColumns }) =>
        !columns.some((column, place) => column === 'company_id' && parentColumns[place] === 'company_id'),
    )
    expect(simple).toEqual([])
  })

  test('every unique key starts with the company, so that none answers for the rows of another one', async () => {
    const keys = await superDb.execute<{ table: string; name: string; first: string }>(sql`
      select t.relname as table, k.relname as name, a.attname as first
      from pg_index i
      join pg_class t on t.oid = i.indrelid
      join pg_class k on k.oid = i.indexrelid
      left join pg_attribute a on a.attrelid = t.oid and a.attnum = i.indkey[0]
      where t.relnamespace = 'app'::regnamespace and i.indisunique
      order by name`)
    const tables = keys.rows.map((key) => key.table)
    expect(tables).toEqual(expect.arrayContaining(TABLES))
    expect(keys.rows.filter((key) => key.first !== 'company_id').map((key) => key.name)).toEqual([])
  })

  test('an id that another company uses is as free as any other', async () => {
    const submitted = await seedReport(superDb, B, ada.id, { state: 'submitted', expenses: [{}] })
    const [reportId, expenseId = ''] = [submitted.id, ...submitted.expenseIds]
    const receiptId = await seedReceipt(B, ada.id)
    const [theirs] = await superDb.select().from(receipt).where(eq(receipt.id, receiptId))
    if (!theirs) throw new Error('The receipt is gone')
    const line = { companyId: A, expenseId, position: 1 }
    await inA(async (tx) => {
      const mine = { companyId: A, ownerId: ada.id }
      const number = await nextNumber(tx, A, 'report')
      await tx.insert(report).values({ ...mine, id: reportId, number, title: 'Same id', currency: 'CHF' })
      await tx.insert(expense).values({ ...mine, id: expenseId, reportId, kind: 'purchase' })
      await tx.insert(receipt).values({ ...theirs, companyId: A })
      await tx.insert(expenseLine).values({ ...line, vatRate: 0, gross: 1, vat: 0 })
    })
    // Not even a role that sees both companies takes one for the other: that of B is submitted, that of A is not.
    await superDb.insert(expenseTax).values({ ...line, label: 'City tax', amount: 1 })
    await inA((tx) => tx.delete(expense).where(eq(expense.id, expenseId)))
    expect(await superDb.$count(expense, eq(expense.id, expenseId))).toBe(1)
  })

  test('every id that is not a reference is known as one', async () => {
    const columns = await superDb.execute<{ name: string }>(sql`
      select t.relname || '.' || a.attname as name
      from pg_class t join pg_attribute a on a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped
      where t.relnamespace = 'app'::regnamespace and t.relkind in ('r', 'p') and a.atttypid = 'uuid'::regtype
        and a.attname not in ('id', 'company_id')
        and not exists (
          select from pg_constraint c where c.contype = 'f' and c.conrelid = t.oid and a.attnum = any (c.conkey)
        )
      order by name`)
    expect(columns.rows.map((column) => column.name)).toEqual([
      'audit_event.actor_id',
      'notice.report_id',
      'reading_use.reading_id',
      'report_comment.expense_id',
      'rule_finding.other_expense_id',
      'setting_change.target_id',
    ])
  })

  test('a row of A that names a row of B is refused by each of them', async () => {
    // The reading of an expense comes with the tables of accounting-schema.ts, whose test tries it.
    const references = (await referencesInApp(superDb)).filter(
      ({ child, parent }) => TABLES.includes(child.replace('app.', '')) && parent !== 'app.reading',
    )
    await expectForeignRowsRefused(superDb, references, { companyId: A, ofOther: ofB, loose: looseInA })
  })
})

test('a reference cannot cross people', async () => {
  const ofCarla = {
    reportId: (await seedReport(superDb, A, carla.id, { state: 'draft', expenses: [] })).id,
    receiptId: await seedReceipt(A, carla.id),
  }
  for (const input of [{ reportId: ofCarla.reportId }, { receiptId: ofCarla.receiptId }]) {
    await expect(seedExpense(superDb, A, ada.id, input)).rejects.toMatchObject(refusedByReference)
  }
  const withTrip = await seedExpense(superDb, A, ada.id, { tripMetres: 1000 })
  const vehicleId = await seedVehicle(superDb, A, carla.id)
  const trip = eq(mileageTrip.expenseId, withTrip)
  await expect(inA((tx) => tx.update(mileageTrip).set({ vehicleId }).where(trip))).rejects.toMatchObject(
    refusedByReference,
  )
  await expect(
    inA((tx) => tx.update(mileageTrip).set({ vehicleId, ownerId: carla.id }).where(trip)),
  ).rejects.toMatchObject(refusedByReference)
})

test('each role has exactly its rights', async () => {
  const tables = ['app.member', 'ref.exchange_rate', ...TABLES.map((table) => `app.${table}`)]
  expect(await rightsOf(superDb, 'reimbear_app', tables)).toMatchInlineSnapshot(`
    [
      "app.accounting_settings: INSERT, SELECT, UPDATE",
      "app.approval: INSERT, SELECT",
      "app.category: INSERT, SELECT, UPDATE",
      "app.counter: INSERT, SELECT, UPDATE",
      "app.expense: DELETE, INSERT, SELECT, UPDATE",
      "app.expense_change: INSERT, SELECT",
      "app.expense_line: DELETE, INSERT, SELECT, UPDATE",
      "app.expense_rule: DELETE, INSERT, SELECT, UPDATE",
      "app.expense_tax: DELETE, INSERT, SELECT, UPDATE",
      "app.file_removal: DELETE, INSERT, SELECT",
      "app.maps_settings: INSERT, SELECT, UPDATE",
      "app.maps_use: INSERT, SELECT, UPDATE (requests)",
      "app.member: SELECT",
      "app.mileage_rate: DELETE, INSERT, SELECT, UPDATE",
      "app.mileage_trip: DELETE, INSERT, SELECT, UPDATE",
      "app.mileage_way: DELETE, INSERT, SELECT",
      "app.notice: DELETE, INSERT, SELECT, UPDATE",
      "app.notice_preference: DELETE, INSERT, SELECT, UPDATE",
      "app.person_settings: INSERT, SELECT, UPDATE",
      "app.policy: INSERT, SELECT, UPDATE",
      "app.policy_amount: DELETE, INSERT, SELECT, UPDATE",
      "app.project: INSERT, SELECT, UPDATE",
      "app.receipt: DELETE, INSERT, SELECT, UPDATE (locked_at, page_count, preview_error, preview_state, retain_until)",
      "app.receipt_page: DELETE, INSERT, SELECT",
      "app.report: DELETE, INSERT, SELECT, UPDATE",
      "app.report_comment: INSERT, SELECT",
      "app.report_step: INSERT, SELECT",
      "app.report_submission: INSERT, SELECT",
      "app.rule_finding: INSERT, SELECT",
      "app.setting_change: INSERT, SELECT",
      "app.team: INSERT, SELECT, UPDATE",
      "app.vat_rate: DELETE, INSERT, SELECT, UPDATE",
      "app.vehicle: INSERT, SELECT, UPDATE",
      "ref.exchange_rate: INSERT, SELECT",
    ]
  `)
  expect(await rightsOf(superDb, 'reimbear_jobs', tables)).toEqual([])
  // Whoever joins a company enters a team, in a transaction of the identity role, which also reads who is a member.
  expect(await rightsOf(superDb, 'reimbear_auth', tables)).toEqual([
    'app.member: SELECT',
    'app.person_settings: INSERT (company_id, team_id, user_id), SELECT (company_id, user_id), ' +
      'UPDATE (manager_id, substitute_from, substitute_id, substitute_until, team_id)',
    'app.team: SELECT (archived_at, company_id, id, manager_id, name, newcomers)',
  ])
  const usage = await superDb.execute<{ name: string }>(sql`
    select rolname as name from pg_roles
    where rolname like 'reimbear%' and rolname <> 'reimbear_owner' and has_schema_privilege(rolname, 'ref', 'usage')`)
  expect(usage.rows).toEqual([{ name: 'reimbear_app' }])
})

test('the directory shows the people of one company and no password column', async () => {
  const company = await insertCompany(superDb, 'Directory')
  const [dan, eve] = [await insertPerson(superDb, 'Dan'), await insertPerson(superDb, 'Eve')]
  const danMember = await insertMember(superDb, company, dan.id, ['admin'])
  const eveMember = await insertMember(superDb, company, eve.id, ['employee', 'manager'])
  await superDb.update(membership).set({ removedAt: new Date() }).where(eq(membership.id, eveMember))
  const people = await withCompany(db, company, (tx) => tx.select().from(memberView).orderBy(memberView.name))
  const common = { companyId: company, locale: 'en' }
  expect(people).toEqual([
    { ...common, userId: dan.id, memberId: danMember, name: 'Dan', email: dan.email, roles: ['admin'], active: true },
    {
      ...common,
      userId: eve.id,
      memberId: eveMember,
      name: 'Eve',
      email: eve.email,
      roles: ['employee', 'manager'],
      active: false,
    },
  ])
  // The identity role sees the same people. Without a company nobody does, not even the superuser.
  const authDb = createDb(database.authUrl)
  const seenByIdentity = await withCompany(authDb, company, (tx) =>
    tx.select().from(memberView).orderBy(memberView.name),
  )
  expect(seenByIdentity).toEqual(people)
  for (const handle of [db, authDb, superDb]) expect(await handle.select().from(memberView)).toEqual([])
  await authDb.$client.end()
  await expect(withCompany(db, company, (tx) => tx.execute(sql`select 1 from auth.membership`))).rejects.toMatchObject(
    denied,
  )
  await expect(
    withCompany(db, company, (tx) => tx.execute(sql`update app.member set name = 'Dana'`)),
  ).rejects.toMatchObject({ cause: { code: expect.stringMatching(/^(42501|55000)$/) } })
})

test('the colleagues of a company come with their manager and their absence', async () => {
  const company = await insertCompany(superDb, 'Colleagues')
  const [dan, eve] = [await insertPerson(superDb, 'Dan'), await insertPerson(superDb, 'Eve')]
  await insertMember(superDb, company, dan.id, ['admin', 'manager'])
  await insertMember(superDb, company, eve.id, ['employee'])
  expect(await seedManager(superDb, company, eve.id, dan.id)).toBe(dan.id)
  const absence = { substituteId: eve.id, substituteFrom: '2026-12-24', substituteUntil: '2026-12-31' }
  await superDb.insert(personSettings).values({ companyId: company, userId: dan.id, ...absence })
  const colleagues = await withCompany(db, company, colleaguesOf)
  expect(colleagues).toHaveLength(2)
  expect(colleagues).toEqual(
    expect.arrayContaining([
      {
        userId: dan.id,
        active: true,
        roles: ['admin', 'manager'],
        managerId: null,
        substitute: { userId: eve.id, from: '2026-12-24', until: '2026-12-31' },
      },
      { userId: eve.id, active: true, roles: ['employee'], managerId: dan.id, substitute: null },
    ]),
  )
})

test('nobody is their own manager or substitute, and an absence is whole', async () => {
  const set = (change: Partial<typeof personSettings.$inferInsert>) =>
    superDb.transaction(async (tx) => {
      await tx.delete(personSettings).where(eq(personSettings.userId, carla.id))
      await tx.insert(personSettings).values({ companyId: A, userId: carla.id, ...change })
    })
  const days = { substituteFrom: '2026-12-24', substituteUntil: '2026-12-31' }
  await set({ managerId: ada.id, substituteId: ada.id, ...days })
  for (const change of [
    { managerId: carla.id },
    { substituteId: carla.id, ...days },
    { substituteId: ada.id },
    days,
    { substituteId: ada.id, substituteFrom: '2026-12-31', substituteUntil: '2026-12-24' },
  ]) {
    await expect(set(change)).rejects.toMatchObject(refusedWith('23514'))
  }
})

test('an expense holds what is right, and any part of a draft can be missing', async () => {
  await inA((tx) => tx.insert(expense).values({ companyId: A, ownerId: ada.id, kind: 'purchase' }))
  const names = Array.from({ length: 50 }, () => 'a'.repeat(100))
  await seedExpense(superDb, A, ada.id, { attendees: names, currency: 'JPY' })
  await seedExpense(superDb, A, ada.id, { tip: 4650 })
  for (const input of [
    { amount: 0 },
    { amount: -4650 },
    { amount: 10 ** 13 + 1 },
    { companyAmount: 0 },
    { currencyDigits: null },
    { currency: 'chf', currencyDigits: 2 },
    { country: 'Switzerland' },
    { tip: -1 },
    { tip: 4651 },
    { rate: '0,92' },
    { attendees: [...names, 'Zoe'] },
    { attendees: ['a'.repeat(101)] },
    { kind: 'reversal' as const },
    { lines: [{ vat: 4651 }] },
    { lines: [{ vat: -348 }] },
    { lines: [{ vatRate: 10_001 }] },
  ]) {
    await expect(seedExpense(superDb, A, ada.id, input), JSON.stringify(input)).rejects.toMatchObject(
      refusedWith('23514'),
    )
  }
})

// ---------------------------------------------------------------------------------------------------------------------
// Approval
// ---------------------------------------------------------------------------------------------------------------------

test('the database refuses an approval by the owner, for the owner, and twice by one person', async () => {
  const { id, approverIds } = await seedReport(superDb, A, ada.id, {
    state: 'submitted',
    expenses: [{}],
    needsSecond: true,
  })
  const [first, second] = approverIds
  const approve = (level: 1 | 2, actorId: string, actingForId: string | null = null) =>
    inA((tx) => seedApproval(tx, { companyId: A, reportId: id, level, actorId, actingForId }))
  await expect(approve(1, ada.id)).rejects.toMatchObject(refusedWith('RB010'))
  await expect(approve(1, first, ada.id)).rejects.toMatchObject(refusedWith('RB010'))
  await approve(1, first, second)
  await inA((tx) => tx.update(report).set({ level: 2 }).where(eq(report.id, id)))
  await expect(approve(2, first)).rejects.toMatchObject(refusedWith('RB010'))
  await approve(2, second)
  const decided = eq(approval.reportId, id)
  await expect(inA((tx) => tx.delete(approval).where(decided))).rejects.toMatchObject(denied)
  await expect(inA((tx) => tx.update(approval).set({ actorId: first }).where(decided))).rejects.toMatchObject(denied)
})

test('one person who approves both levels at the same moment gets one of them', async () => {
  for (let round = 0; round < 20; round++) {
    const seeded = await seedReport(superDb, A, ada.id, { state: 'submitted', expenses: [{}], needsSecond: true })
    const values = { companyId: A, reportId: seeded.id, actorId: seeded.approverIds[0] }
    const outcomes = await Promise.all([
      outcomeOf(
        inA(async (tx) => {
          await seedApproval(tx, { ...values, level: 1 })
          await tx.update(report).set({ level: 2 }).where(eq(report.id, seeded.id))
        }),
      ),
      outcomeOf(inA((tx) => seedApproval(tx, { ...values, level: 2 }))),
    ])
    expect(outcomes).toEqual(['ok', 'RB010'])
  }
})

test('an approval is only for what lies submitted now', async () => {
  const approve = ({ id, approverIds: [first, second] }: SeededReport, level: 1 | 2, round: number) => {
    const actorId = level === 1 ? first : second
    return outcomeOf(inA((tx) => seedApproval(tx, { companyId: A, reportId: id, level, round, actorId })))
  }
  for (const state of STATES.filter((each) => each !== 'submitted')) {
    const seeded = await seedReport(superDb, A, ada.id, { state, expenses: [{}] })
    // The level that has no approval yet, so that nothing else refuses it.
    expect(await approve(seeded, state === 'draft' ? 1 : 2, 1), state).toBe('RB010')
  }
  const again = await seedReport(superDb, A, ada.id, { state: 'submitted', expenses: [{}], needsSecond: true })
  const move = (values: Partial<typeof report.$inferInsert>) =>
    inA((tx) => tx.update(report).set(values).where(eq(report.id, again.id)))
  await move({ state: 'draft', round: 2 })
  expect(await approve(again, 1, 2)).toBe('RB010')
  await seedSubmission(superDb, { companyId: A, reportId: again.id, round: 2, total: 4650 })
  await move({ state: 'submitted' })
  expect(await approve(again, 1, 1)).toBe('RB010')
  expect(await approve(again, 1, 3)).toBe('RB010')
  expect(await approve(again, 2, 2)).toBe('RB010')
  expect(await approve(again, 1, 2)).toBe('ok')
  await move({ level: 2 })
  expect(await approve(again, 2, 2)).toBe('ok')
})

test('a refusal has a reason', async () => {
  const { id, approverIds } = await seedReport(superDb, A, ada.id, { state: 'submitted', expenses: [{}] })
  const refusal = { companyId: A, reportId: id, level: 1, actorId: approverIds[0], decision: 'refused' } as const
  await expect(seedApproval(superDb, refusal)).rejects.toMatchObject(refusedWith('23514'))
  await seedApproval(superDb, { ...refusal, reason: 'Two people were there' })
})

// ---------------------------------------------------------------------------------------------------------------------
// What no longer changes
// ---------------------------------------------------------------------------------------------------------------------

const PARTS = ['expense', 'expense_line', 'expense_tax', 'mileage_trip'] as const

/** One statement on the row that the table has for an expense, by a transaction of A. */
function changePart(
  table: (typeof PARTS)[number],
  kind: 'insert' | 'update' | 'delete',
  target: { expenseId: string; reportId: string; spareId: string },
): Promise<unknown> {
  const { expenseId, reportId, spareId } = target
  const line = { companyId: A, expenseId, position: 2, vatRate: 0, gross: 1, vat: 0 }
  return inA((tx) => {
    switch (`${table} ${kind}` as const) {
      case 'expense insert':
        return tx.insert(expense).values({ companyId: A, ownerId: ada.id, reportId, kind: 'purchase' })
      case 'expense update':
        return tx.update(expense).set({ note: 'With a client' }).where(eq(expense.id, expenseId))
      case 'expense delete':
        return tx.delete(expense).where(eq(expense.id, expenseId))
      case 'expense_line insert':
        return tx.insert(expenseLine).values(line)
      case 'expense_line update':
        return tx.update(expenseLine).set({ account: '6000' }).where(eq(expenseLine.expenseId, expenseId))
      case 'expense_line delete':
        return tx.delete(expenseLine).where(eq(expenseLine.expenseId, expenseId))
      case 'expense_tax insert':
        return tx.insert(expenseTax).values({ companyId: A, expenseId, position: 2, label: 'State tax', amount: 1 })
      case 'expense_tax update':
        return tx.update(expenseTax).set({ amount: 1 }).where(eq(expenseTax.expenseId, expenseId))
      case 'expense_tax delete':
        return tx.delete(expenseTax).where(eq(expenseTax.expenseId, expenseId))
      case 'mileage_trip insert':
        // The trip of another expense, moved here: an expense has one trip, so a new one would be a duplicate.
        return tx.execute(sql`
          insert into app.mileage_trip (expense_id, company_id, owner_id, vehicle_id, from_place, to_place, metres,
            year, rule_source, rule_from)
          select ${spareId}, company_id, owner_id, vehicle_id, from_place, to_place, metres, year, rule_source,
            rule_from
          from app.mileage_trip where expense_id = ${expenseId}`)
      case 'mileage_trip update':
        return tx.update(mileageTrip).set({ metres: 1 }).where(eq(mileageTrip.expenseId, expenseId))
      case 'mileage_trip delete':
        return tx.delete(mileageTrip).where(eq(mileageTrip.expenseId, expenseId))
    }
  }) as Promise<unknown>
}

/** A report with one expense that has every row, and one that has no trip yet. */
async function seedFullReport(state: ReportState) {
  const seeded = await seedReport(superDb, A, ada.id, { state, expenses: [FULL, { lines: [BOOKED] }] })
  const [expenseId = '', spareId = ''] = seeded.expenseIds
  return { ...seeded, reportId: seeded.id, expenseId, spareId }
}

test('in a draft every row changes', async () => {
  const target = await seedFullReport('draft')
  for (const table of [...PARTS].reverse()) {
    for (const kind of ['insert', 'update', 'delete'] as const) await changePart(table, kind, target)
  }
})

test('after review the database refuses every change', async () => {
  for (const state of ['reviewed', 'exported', 'reimbursed'] as const) {
    const target = await seedFullReport(state)
    for (const table of PARTS) {
      for (const kind of ['insert', 'update', 'delete'] as const) {
        await expect(changePart(table, kind, target), `${kind} of ${table}, ${state}`).rejects.toMatchObject(
          refusedWith('RB011'),
        )
      }
    }
    const recategorize = { categoryId: await seedCategory(superDb, A) }
    await expect(
      inA((tx) => tx.update(expense).set(recategorize).where(eq(expense.id, target.expenseId))),
    ).rejects.toMatchObject(refusedWith('RB011'))
  }
})

describe('what was submitted no longer moves', () => {
  test.each(['submitted', 'approved'] as const)('the expenses of a report that is %s', async (state) => {
    const target = await seedFullReport(state)
    const draft = await seedReport(superDb, A, ada.id, { state: 'draft', expenses: [{}] })
    const waiting = await seedExpense(superDb, A, ada.id)
    const change = (values: Partial<typeof expense.$inferInsert>, id = target.expenseId) =>
      inA((tx) => tx.update(expense).set(values).where(eq(expense.id, id)))
    for (const values of [
      { amount: 1 },
      { currency: 'EUR' },
      { companyAmount: 1 },
      { rate: '2' },
      { spentOn: '2026-12-02' },
      { country: 'FR' },
      { receiptId: await seedReceipt(A, ada.id) },
      { ownerId: carla.id },
      { reportId: null },
      { reportId: draft.id },
      { lockedAt: null },
      { withdrawnAt: new Date() },
      { merchant: 'Another place', categoryId: null },
    ]) {
      await expect(change(values), JSON.stringify(values)).rejects.toMatchObject(refusedWith('RB011'))
    }
    // Into the report, from no report and from a draft.
    for (const id of [waiting, draft.expenseIds[0] ?? '']) {
      await expect(change({ reportId: target.reportId }, id)).rejects.toMatchObject(refusedWith('RB011'))
    }
    for (const table of ['expense_tax', 'mileage_trip'] as const) {
      for (const kind of ['insert', 'update', 'delete'] as const) {
        await expect(changePart(table, kind, target), `${kind} of ${table}`).rejects.toMatchObject(refusedWith('RB011'))
      }
    }
    // A row that belongs to a draft cannot be moved into the report either.
    const spareLine = eq(expenseLine.expenseId, waiting)
    if (state === 'submitted') {
      await expect(
        inA((tx) => tx.update(expenseLine).set({ expenseId: target.expenseId, position: 2 }).where(spareLine)),
      ).rejects.toMatchObject(refusedWith('RB011'))
    }
  })

  test('the accountant corrects the category, the project and the lines of an approved report only', async () => {
    const values = { categoryId: await seedCategory(superDb, A), version: 2, updatedAt: new Date() }
    const correct = async (state: ReportState) => {
      const target = await seedFullReport(state)
      return [
        await outcomeOf(inA((tx) => tx.update(expense).set(values).where(eq(expense.id, target.expenseId)))),
        await outcomeOf(changePart('expense_line', 'insert', target)),
        await outcomeOf(changePart('expense_line', 'update', target)),
        await outcomeOf(changePart('expense_line', 'delete', target)),
      ]
    }
    expect(await correct('submitted')).toEqual(['RB011', 'RB011', 'RB011', 'RB011'])
    expect(await correct('approved')).toEqual(['ok', 'ok', 'ok', 'ok'])
  })

  test('the total, the owner and what decides the approvals of a report', async () => {
    for (const state of STATES) {
      const { id } = await seedReport(superDb, A, ada.id, { state, expenses: [{}] })
      const change = (values: Partial<typeof report.$inferInsert>) =>
        outcomeOf(inA((tx) => tx.update(report).set(values).where(eq(report.id, id))))
      const once = state === 'draft' ? 'ok' : 'RB014'
      expect(await change({ total: 1 }), state).toBe(once)
      expect(await change({ currency: 'EUR' }), state).toBe(once)
      expect(await change({ needsSecond: true }), state).toBe(once)
      expect(await change({ ownerId: carla.id }), state).toBe('RB014')
      expect(await change({ reversesId: id }), state).toBe('RB014')
      expect(await change({ createdAt: new Date() }), state).toBe('RB014')
      expect(await change({ title: 'Trip to Bern' }), state).toBe('ok')
    }
  })
})

test('an expense that was submitted is withdrawn, never deleted, and its report stays', async () => {
  const { reportId, expenseId, spareId } = await seedFullReport('submitted')
  const newRound = { state: 'draft', round: 2 } as const
  await inA((tx) => tx.update(report).set(newRound).where(eq(report.id, reportId)))
  await expect(inA((tx) => tx.delete(expense).where(eq(expense.id, expenseId)))).rejects.toMatchObject(
    refusedWith('RB011'),
  )
  await expect(
    inA((tx) => tx.update(expense).set({ lockedAt: null }).where(eq(expense.id, expenseId))),
  ).rejects.toMatchObject(refusedWith('RB011'))
  await inA((tx) =>
    tx.update(expense).set({ reportId: null, withdrawnAt: new Date() }).where(eq(expense.reportId, reportId)),
  )
  await expect(inA((tx) => tx.delete(expense).where(eq(expense.id, spareId)))).rejects.toMatchObject(
    refusedWith('RB011'),
  )
  await expect(inA((tx) => tx.delete(report).where(eq(report.id, reportId)))).rejects.toMatchObject(refusedByRestrict)
})

test('a draft that was never submitted is deleted with its steps, and an expense with its rows', async () => {
  const { reportId, expenseId } = await seedFullReport('draft')
  await inA(async (tx) => {
    await tx.update(expense).set({ reportId: null }).where(eq(expense.reportId, reportId))
    await tx.delete(report).where(eq(report.id, reportId))
    await tx.delete(expense).where(eq(expense.id, expenseId))
  })
  expect(await superDb.$count(expenseSchema.reportStep, eq(expenseSchema.reportStep.reportId, reportId))).toBe(0)
  for (const table of [expenseLine, expenseTax, mileageTrip]) {
    expect(await superDb.$count(table, eq(table.expenseId, expenseId))).toBe(0)
  }
})

test('a receipt that was submitted stays', async () => {
  const id = await seedReceipt(A, ada.id)
  const change = (values: Partial<typeof receipt.$inferInsert>) =>
    outcomeOf(inA((tx) => tx.update(receipt).set(values).where(eq(receipt.id, id))))
  const remove = () => outcomeOf(inA((tx) => tx.delete(receipt).where(eq(receipt.id, id))))
  expect(await change({ lockedAt: new Date(), retainUntil: '2036-12-31' })).toBe('ok')
  expect(await remove()).toBe('RB013')
  expect(await change({ lockedAt: null })).toBe('RB013')
  expect(await change({ retainUntil: '2036-12-30' })).toBe('RB013')
  expect(await change({ retainUntil: null })).toBe('RB013')
  expect(await change({ retainUntil: '2037-12-31', previewState: 'ready', pageCount: 1 })).toBe('ok')
  expect(await change({ sha256: Buffer.alloc(32) })).toBe('42501')
  const unused = await seedReceipt(A, ada.id)
  await inA((tx) => tx.delete(receipt).where(eq(receipt.id, unused)))
  expect(await superDb.$count(receipt, eq(receipt.id, unused))).toBe(0)
})

// ---------------------------------------------------------------------------------------------------------------------
// States
// ---------------------------------------------------------------------------------------------------------------------

test('a change of state outside the table is refused', async () => {
  const allowed: string[] = []
  for (const from of STATES) {
    for (const to of STATES) {
      const { id, approverIds } = await seedReport(superDb, A, ada.id, { state: from, expenses: [{ lines: [BOOKED] }] })
      // Everything that any state asks for is there, so that only the pair is judged.
      if (from === 'draft') {
        await seedSubmission(superDb, { companyId: A, reportId: id, round: 1, total: 4650 })
        await superDb.update(expense).set({ lockedAt: new Date() }).where(eq(expense.reportId, id))
      }
      if (from === 'draft' || from === 'submitted') {
        await superDb.transaction(async (tx) => {
          // Without the triggers, which refuse the approval of a draft.
          await tx.execute(sql`set local session_replication_role = replica`)
          await seedApproval(tx, { companyId: A, reportId: id, level: 1, actorId: approverIds[0] })
        })
      }
      const round = to === 'draft' && from !== 'draft' ? 2 : 1
      const outcome = await outcomeOf(inA((tx) => tx.update(report).set({ state: to, round }).where(eq(report.id, id))))
      if (from === to) expect(outcome, from).toBe('ok')
      else if (outcome === 'ok') allowed.push(`${from} to ${to}`)
      else expect(outcome, `${from} to ${to}`).toBe('RB012')
    }
  }
  expect(allowed.sort()).toEqual(STATE_PAIRS.map(([from, to]) => `${from} to ${to}`).sort())
})

test('a report is not submitted without what it sends, and a new round starts exactly when it goes back', async () => {
  const { id } = await seedReport(superDb, A, ada.id, { state: 'draft', expenses: [{ lockedAt: new Date() }] })
  const change = (values: Partial<typeof report.$inferInsert>) =>
    outcomeOf(inA((tx) => tx.update(report).set(values).where(eq(report.id, id))))
  expect(await change({ state: 'submitted' })).toBe('RB012')
  await seedSubmission(superDb, { companyId: A, reportId: id, round: 1, total: 4650 })
  expect(await change({ round: 2 })).toBe('RB012')
  expect(await change({ state: 'submitted', total: 4650 })).toBe('ok')
  expect(await change({ state: 'draft' })).toBe('RB012')
  expect(await change({ state: 'draft', round: 2 })).toBe('ok')
  expect(await change({ round: 1 })).toBe('RB012')
  expect(await change({ state: 'submitted' })).toBe('RB012')
})

test('a report is not submitted while one of its expenses could still be deleted', async () => {
  const locked = { lockedAt: new Date() }
  const { id, expenseIds } = await seedReport(superDb, A, ada.id, { state: 'draft', expenses: [locked, {}] })
  const send = () => outcomeOf(inA((tx) => tx.update(report).set({ state: 'submitted' }).where(eq(report.id, id))))
  await seedSubmission(superDb, { companyId: A, reportId: id, round: 1, total: 9300 })
  expect(await send()).toBe('RB012')
  await superDb
    .update(expense)
    .set(locked)
    .where(eq(expense.id, expenseIds[1] ?? ''))
  expect(await send()).toBe('ok')
  // An expense that joins in a later round is locked like the others.
  await inA((tx) => tx.update(report).set({ state: 'draft', round: 2 }).where(eq(report.id, id)))
  await seedExpense(superDb, A, ada.id, { reportId: id })
  await seedSubmission(superDb, { companyId: A, reportId: id, round: 2, total: 13_950 })
  expect(await send()).toBe('RB012')
})

describe('a report is not approved without its approvals', () => {
  const moveIn = (id: string) => (values: Partial<typeof report.$inferInsert>) =>
    outcomeOf(inA((tx) => tx.update(report).set(values).where(eq(report.id, id))))

  test('one level', async () => {
    const { id, approverIds } = await seedReport(superDb, A, ada.id, { state: 'submitted', expenses: [{}] })
    const [first] = approverIds
    const move = moveIn(id)
    expect(await move({ state: 'approved' })).toBe('RB012')
    await seedApproval(superDb, {
      companyId: A,
      reportId: id,
      level: 1,
      actorId: first,
      decision: 'refused',
      reason: 'No',
    })
    expect(await move({ state: 'approved' })).toBe('RB012')
    // The next round needs an approval of its own, and so does the one after it.
    expect(await move({ state: 'draft', round: 2 })).toBe('ok')
    await seedSubmission(superDb, { companyId: A, reportId: id, round: 2, total: 4650 })
    expect(await move({ state: 'submitted' })).toBe('ok')
    await seedApproval(superDb, { companyId: A, reportId: id, level: 1, actorId: first, round: 2 })
    expect(await move({ state: 'approved' })).toBe('ok')
    expect(await move({ state: 'draft', round: 3 })).toBe('ok')
    await seedSubmission(superDb, { companyId: A, reportId: id, round: 3, total: 4650 })
    expect(await move({ state: 'submitted' })).toBe('ok')
    expect(await move({ state: 'approved' })).toBe('RB012')
  })

  test('two levels', async () => {
    const seeded = await seedReport(superDb, A, ada.id, { state: 'submitted', expenses: [{}], needsSecond: true })
    const { id, approverIds } = seeded
    const move = moveIn(id)
    expect(await move({ level: 2 })).toBe('RB012')
    await seedApproval(superDb, { companyId: A, reportId: id, level: 1, actorId: approverIds[0] })
    expect(await move({ state: 'approved' })).toBe('RB012')
    expect(await move({ level: 2 })).toBe('ok')
    expect(await move({ state: 'approved' })).toBe('RB012')
    await seedApproval(superDb, { companyId: A, reportId: id, level: 2, actorId: approverIds[1] })
    expect(await move({ state: 'approved' })).toBe('ok')
  })

  test('a report starts as a draft', async () => {
    const values = { companyId: A, ownerId: ada.id, title: 'Shortcut', currency: 'CHF' }
    for (const state of STATES.slice(1)) {
      const number = await inA((tx) => nextNumber(tx, A, 'report'))
      await expect(
        inA((tx) => tx.insert(report).values({ ...values, number, state })),
        state,
      ).rejects.toMatchObject(refusedWith('RB012'))
    }
  })
})

test('a report is reviewed only when its booked lines are whole and add up', async () => {
  const half = { gross: 2325, vat: 174, bookedGross: 2325, bookedVat: 174, bookedRecoverable: 174 }
  const review = async (expenses: ExpenseInput[]) => {
    const { id } = await seedReport(superDb, A, ada.id, { state: 'approved', expenses })
    return outcomeOf(inA((tx) => tx.update(report).set({ state: 'reviewed' }).where(eq(report.id, id))))
  }
  expect(await review([{ lines: [BOOKED] }])).toBe('ok')
  expect(
    await review([
      {
        lines: [
          { ...BOOKED, ...half },
          { ...BOOKED, ...half },
        ],
      },
    ]),
  ).toBe('ok')
  // VAT that is not recovered needs no account.
  expect(await review([{ lines: [{ ...BOOKED, bookedRecoverable: 0, bookedVatAccount: null }] }])).toBe('ok')
  for (const lines of [
    [],
    [{}],
    [{ ...BOOKED, ...half }],
    [{ ...BOOKED, gross: 4649 }],
    [{ ...BOOKED, bookedGross: 4649 }],
    [{ ...BOOKED, bookedAccount: null }],
    [{ ...BOOKED, bookedAccount: '' }],
    [{ ...BOOKED, bookedVatAccount: null }],
  ]) {
    // The first expense is right: every one of them counts.
    expect(await review([{ lines: [BOOKED] }, { lines }]), JSON.stringify(lines)).toBe('RB012')
  }
})

// ---------------------------------------------------------------------------------------------------------------------
// Reversals
// ---------------------------------------------------------------------------------------------------------------------

type Reversal = {
  report?: Partial<typeof report.$inferInsert>
  expense?: Partial<typeof expense.$inferInsert>
  line?: Partial<typeof expenseLine.$inferInsert>
  /** How many expenses of the original to leave out. */
  leaveOut?: number
  /** How many lines of each expense to leave out. */
  leaveOutLines?: number
}

/** Writes the exact negative of a report in one transaction of A, but for the given changes. Returns its id. */
async function reverse(tx: Tx, originalId: string, changes: Reversal = {}): Promise<string> {
  const id = randomUUID()
  const [original] = await tx.select().from(report).where(eq(report.id, originalId))
  if (!original) throw new Error('The report is gone')
  const minus = (amount: number | null) => (amount === null ? null : 0 - amount)
  await tx.insert(report).values({
    id,
    companyId: A,
    ownerId: original.ownerId,
    number: await nextNumber(tx, A, 'report'),
    title: original.title,
    state: 'reviewed',
    currency: original.currency,
    total: minus(original.total),
    reversesId: original.id,
    ...changes.report,
  })
  const expenses = await tx.select().from(expense).where(eq(expense.reportId, original.id))
  for (const row of expenses.slice(changes.leaveOut ?? 0)) {
    const expenseId = randomUUID()
    await tx.insert(expense).values({
      id: expenseId,
      companyId: A,
      ownerId: row.ownerId,
      reportId: id,
      kind: 'reversal',
      reversesId: row.id,
      currency: row.currency,
      currencyDigits: row.currencyDigits,
      amount: minus(row.amount),
      companyAmount: minus(row.companyAmount),
      ...changes.expense,
    })
    const lines = await tx.select().from(expenseLine).where(eq(expenseLine.expenseId, row.id))
    for (const line of lines.slice(changes.leaveOutLines ?? 0)) {
      await tx.insert(expenseLine).values({
        ...line,
        id: randomUUID(),
        expenseId,
        gross: 0 - line.gross,
        vat: 0 - line.vat,
        bookedGross: minus(line.bookedGross),
        bookedVat: minus(line.bookedVat),
        bookedRecoverable: minus(line.bookedRecoverable),
        ...changes.line,
      })
    }
  }
  return id
}

describe('a reversal is the exact negative, and cannot be reversed', () => {
  const inEuros = { currency: 'EUR', amount: 10_000, companyAmount: 9249, rate: '0.9249', rateSource: 'ecb' as const }

  test('of a report that is reviewed, exported or reimbursed, once', async () => {
    for (const state of STATES) {
      const { id } = await seedReport(superDb, A, ada.id, { state, expenses: [{}, inEuros] })
      const possible = ['reviewed', 'exported', 'reimbursed'].includes(state)
      expect(await outcomeOf(inA((tx) => reverse(tx, id))), state).toBe(possible ? 'ok' : 'RB015')
      if (possible) expect(await outcomeOf(inA((tx) => reverse(tx, id)))).toBe('23505')
    }
  })

  test('it starts as reviewed, and as nothing else', async () => {
    const { id } = await seedReport(superDb, A, ada.id, { state: 'reviewed', expenses: [{}] })
    for (const state of STATES.filter((each) => each !== 'reviewed')) {
      expect(await outcomeOf(inA((tx) => reverse(tx, id, { report: { state } }))), state).toBe('RB012')
    }
    expect(await superDb.$count(report, eq(report.reversesId, id))).toBe(0)
  })

  test('it is exported and reimbursed, never reversed or changed afterwards', async () => {
    const { id } = await seedReport(superDb, A, ada.id, { state: 'reviewed', expenses: [{}] })
    const reversalId = await inA((tx) => reverse(tx, id))
    expect(await outcomeOf(inA((tx) => reverse(tx, reversalId)))).toBe('RB015')
    const ofReversal = eq(expense.reportId, reversalId)
    const [row] = await superDb.select().from(expense).where(ofReversal)
    const later = { companyId: A, ownerId: ada.id, reportId: reversalId, kind: 'purchase' } as const
    expect(await outcomeOf(inA((tx) => tx.insert(expense).values(later)))).toBe('RB011')
    const line = { companyId: A, expenseId: row?.id ?? '', position: 2, vatRate: 0, gross: -1, vat: 0 }
    expect(await outcomeOf(inA((tx) => tx.insert(expenseLine).values(line)))).toBe('RB011')
    expect(await outcomeOf(inA((tx) => tx.delete(expense).where(ofReversal)))).toBe('RB011')
    for (const state of ['exported', 'reimbursed'] as const) {
      await inA((tx) => tx.update(report).set({ state }).where(eq(report.id, reversalId)))
    }
  })

  test.each<[string, Reversal]>([
    ['the total', { report: { total: -1 } }],
    ['the currency', { report: { currency: 'EUR' } }],
    ['an expense', { leaveOut: 1 }],
    ['every expense', { leaveOut: 2 }],
    ['a missing line', { leaveOutLines: 1 }],
    ['the position of a line', { line: { position: 2 } }],
    ['a VAT rate', { line: { vatRate: 770 } }],
    ['an amount', { expense: { amount: -1 } }],
    ['the currency of an expense', { expense: { currency: 'USD' } }],
    ['the decimals of a currency', { expense: { currencyDigits: 0 } }],
    ['an amount in the currency of the company', { expense: { companyAmount: -1 } }],
    ['a line', { line: { gross: -1, vat: 0 } }],
    ['a VAT amount', { line: { vat: 0 } }],
    ['a booked amount', { line: { bookedGross: -1 } }],
    ['the VAT recovered', { line: { bookedRecoverable: 0 } }],
    ['a booked account', { line: { bookedAccount: '9999' } }],
  ])('it is refused when it differs by %s', async (_what, changes) => {
    const { id } = await seedReport(superDb, A, ada.id, { state: 'reviewed', expenses: [{}, inEuros] })
    expect(await outcomeOf(inA((tx) => reverse(tx, id, changes)))).toBe('RB015')
    expect(await superDb.$count(report, eq(report.reversesId, id))).toBe(0)
  })

  test('it holds nothing more than the original', async () => {
    const { id } = await seedReport(superDb, A, ada.id, { state: 'reviewed', expenses: [{}] })
    const withMore = inA(async (tx) => {
      const reversalId = await reverse(tx, id)
      await tx.insert(expense).values({ companyId: A, ownerId: ada.id, reportId: reversalId, kind: 'purchase' })
    })
    expect(await outcomeOf(withMore)).toBe('RB015')
  })

  test('it is never deleted, with or without expenses', async () => {
    for (const expenses of [[], [{}]]) {
      const { id } = await seedReport(superDb, A, ada.id, { state: 'reviewed', expenses })
      const remove = (reversalId: string) => inA((tx) => tx.delete(report).where(eq(report.id, reversalId)))
      const reversalId = await inA((tx) => reverse(tx, id))
      for (const state of ['reviewed', 'exported', 'reimbursed'] as const) {
        await inA((tx) => tx.update(report).set({ state }).where(eq(report.id, reversalId)))
        expect(await outcomeOf(remove(reversalId)), `${state}, ${expenses.length}`).toBe('RB014')
      }
      expect(await superDb.$count(report, eq(report.id, reversalId))).toBe(1)
    }
  })

  test('an expense takes another one back only in the reversal of its report', async () => {
    const seeded = await seedReport(superDb, A, ada.id, { state: 'reviewed', expenses: [{}] })
    const other = await seedReport(superDb, A, ada.id, { state: 'reviewed', expenses: [{}] })
    const draft = await seedReport(superDb, A, ada.id, { state: 'draft', expenses: [{}] })
    const [expenseId = ''] = seeded.expenseIds
    const values = { companyId: A, ownerId: ada.id, currency: 'CHF', currencyDigits: 2 } as const
    const takesBack = { kind: 'reversal', reversesId: expenseId } as const
    // The exact negative, an amount of another sign, and no amount: none belongs in a draft, or in no report.
    for (const amount of [-4650, 999, null]) {
      for (const reportId of [draft.id, null]) {
        const row = { ...values, ...takesBack, reportId, amount, companyAmount: amount }
        expect(await outcomeOf(inA((tx) => tx.insert(expense).values(row))), `${amount}, ${reportId}`).toBe('RB015')
      }
    }
    // Nor does a purchase become one.
    for (const id of [draft.expenseIds[0] ?? '', await seedExpense(superDb, A, ada.id)]) {
      const become = inA((tx) => tx.update(expense).set(takesBack).where(eq(expense.id, id)))
      expect(await outcomeOf(become)).toBe('RB015')
    }
    // In the reversal of another report, the expense is not one of those taken back.
    expect(await outcomeOf(inA((tx) => reverse(tx, other.id, { expense: takesBack })))).toBe('RB015')
    // Nothing stands in the way of the reversal itself.
    expect(await outcomeOf(inA((tx) => reverse(tx, seeded.id)))).toBe('ok')
  })

  test('it holds nothing more when its check has run before the commit', async () => {
    const { id } = await seedReport(superDb, A, ada.id, { state: 'reviewed', expenses: [{}] })
    const checkedThen = (mode: 'immediate' | 'deferred', more: (tx: Tx, reversalId: string) => Promise<unknown>) =>
      outcomeOf(
        inA(async (tx) => {
          const reversalId = await reverse(tx, id)
          await tx.execute(sql`set constraints all immediate`)
          await tx.execute(sql.raw(`set constraints all ${mode}`))
          await more(tx, reversalId)
        }),
      )
    const purchase = (tx: Tx, reportId: string) =>
      tx.insert(expense).values({ ...PURCHASE, companyId: A, ownerId: ada.id, reportId })
    const line = async (tx: Tx, reportId: string) => {
      const [row] = await tx.select().from(expense).where(eq(expense.reportId, reportId))
      const values = { companyId: A, expenseId: row?.id ?? '', position: 2, vatRate: 0, gross: 777, vat: 0 }
      await tx.insert(expenseLine).values({ ...values, bookedGross: 777 })
    }
    for (const mode of ['immediate', 'deferred'] as const) {
      expect(await checkedThen(mode, purchase), mode).toBe('RB015')
      expect(await checkedThen(mode, line), mode).toBe('RB015')
    }
    expect(await checkedThen('deferred', async () => {})).toBe('ok')
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// At the same moment
// ---------------------------------------------------------------------------------------------------------------------

const ROUNDS = 40

describe('a review and an edit at the same moment', () => {
  /**
   * Runs both in transactions that are open together. The one that goes first has made its change and not committed it
   * when the other starts to make its own.
   */
  async function overlap<First, Second>(first: (tx: Tx) => Promise<First>, second: (tx: Tx) => Promise<Second>) {
    const changed = Promise.withResolvers<void>()
    return Promise.all([
      inA(async (tx) => {
        try {
          return await first(tx)
        } finally {
          changed.resolve()
          await sleep(10)
        }
      }),
      changed.promise.then(() => outcomeAndResult(inA(second))),
    ])
  }

  test('the edit lands before the review or is refused', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const seeded = await seedReport(superDb, A, ada.id, { state: 'approved', expenses: [{ lines: [BOOKED] }] })
      const [expenseId = ''] = seeded.expenseIds
      const review = async (tx: Tx) => {
        await lockReports(tx, [seeded.id])
        await tx.update(report).set({ state: 'reviewed' }).where(eq(report.id, seeded.id))
      }
      // The edit takes no lock by itself, and leaves lines that no review accepts: both cannot succeed.
      const edit = (tx: Tx) =>
        tx.update(expenseLine).set({ bookedAccount: null }).where(eq(expenseLine.expenseId, expenseId))
      if (round % 4 === 0) {
        expect((await overlap(review, edit))[1].outcome).toBe('RB011')
      } else if (round % 4 === 1) {
        expect((await overlap(edit, review))[1].outcome).toBe('RB012')
      } else {
        const outcomes = await Promise.all([outcomeOf(inA(edit)), outcomeOf(inA(review))])
        expect(['ok,RB012', 'RB011,ok']).toContain(outcomes.join())
      }
      const [line] = await superDb.select().from(expenseLine).where(eq(expenseLine.expenseId, expenseId))
      expect(line?.bookedAccount).toBe((await reportOf(seeded.id)).state === 'reviewed' ? '5820' : null)
    }
  })

  /** Adds a tax without taking any lock by itself. */
  const addTax = (tx: Tx, expenseId: string) =>
    tx.insert(expenseTax).values({ companyId: A, expenseId, position: 1, label: 'City tax', amount: 1 })

  /** Submits a report as the product does, once it is locked. Returns how many taxes were sent. */
  const submit = async (tx: Tx, reportId: string, expenseId: string) => {
    const sent = await tx.select().from(expenseTax).where(eq(expenseTax.expenseId, expenseId))
    await seedSubmission(tx, { companyId: A, reportId, round: 1, total: 4650 })
    await tx.update(expense).set({ lockedAt: new Date() }).where(eq(expense.reportId, reportId))
    await tx.update(report).set({ state: 'submitted', total: 4650 }).where(eq(report.id, reportId))
    return sent.length
  }

  test('an edit that read a draft lands before the submission or is refused', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const seeded = await seedReport(superDb, A, ada.id, { state: 'draft', expenses: [{}] })
      const { id, approverIds } = seeded
      const [expenseId = ''] = seeded.expenseIds
      const [before] = await inA((tx) => lockReports(tx, [id]))
      expect(before?.state).toBe('draft')
      const send = async (tx: Tx) => {
        await lockReports(tx, [id])
        return submit(tx, id, expenseId)
      }
      if (round % 2) {
        const [, sent] = await overlap((tx) => addTax(tx, expenseId), send)
        expect(sent).toEqual({ outcome: 'ok', result: 1 })
      } else {
        const [sent, edited] = await overlap(send, (tx) => addTax(tx, expenseId))
        expect([sent, edited.outcome]).toEqual([0, 'RB011'])
      }
      await inA(async (tx) => {
        await lockReports(tx, [id])
        await seedApproval(tx, { companyId: A, reportId: id, level: 1, actorId: approverIds[0] })
        await tx.update(report).set({ state: 'approved' }).where(eq(report.id, id))
      })
      expect(await outcomeOf(inA((tx) => addTax(tx, expenseId)))).toBe('RB011')
    }
  })

  test('an edit of an expense that joins a report meanwhile is sent with it or refused', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const { id } = await seedReport(superDb, A, ada.id, { state: 'draft', expenses: [] })
      const expenseId = await seedExpense(superDb, A, ada.id)
      const joinAndSend = async (tx: Tx) => {
        await lockReports(tx, [id])
        await lockExpenses(tx, [expenseId])
        await tx.update(expense).set({ reportId: id }).where(eq(expense.id, expenseId))
        return submit(tx, id, expenseId)
      }
      if (round % 2) {
        const [, sent] = await overlap((tx) => addTax(tx, expenseId), joinAndSend)
        expect(sent).toEqual({ outcome: 'ok', result: 1 })
      } else {
        const [sent, edited] = await overlap(joinAndSend, (tx) => addTax(tx, expenseId))
        expect([sent, edited.outcome]).toEqual([0, 'RB011'])
      }
    }
  })

  test('an expense that joins a report while it is submitted is locked or refused', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const { id } = await seedReport(superDb, A, ada.id, { state: 'draft', expenses: [{ lockedAt: new Date() }] })
      await seedSubmission(superDb, { companyId: A, reportId: id, round: 1, total: 4650 })
      const loose = await seedExpense(superDb, A, ada.id)
      // Neither locks the report by itself.
      const join = (tx: Tx) => tx.update(expense).set({ reportId: id }).where(eq(expense.id, loose))
      const send = (tx: Tx) => tx.update(report).set({ state: 'submitted' }).where(eq(report.id, id))
      if (round % 2) expect((await overlap(join, send))[1].outcome).toBe('RB012')
      else expect((await overlap(send, join))[1].outcome).toBe('RB011')
    }
  })
})

describe('what another transaction has not committed yet is refused, not left unjudged', () => {
  /**
   * Runs the second change while the first is made and not committed. The first is committed while the second still
   * waits in its statement, so the references of the second, which are checked at its end, find the rows of the first.
   */
  async function whileOpen(first: (tx: Tx) => Promise<unknown>, second: (tx: Tx) => Promise<unknown>) {
    const changed = Promise.withResolvers<void>()
    const [open, late] = await Promise.all([
      outcomeOf(
        inA(async (tx) => {
          try {
            await first(tx)
          } finally {
            changed.resolve()
          }
          await sleep(100)
        }),
      ),
      changed.promise.then(() => outcomeOf(inA(second))),
    ])
    expect(open).toBe('ok')
    return late
  }
  /** Keeps a statement open once its row was judged and written, until the other transaction is committed. */
  const waiting = { waited: sql`pg_sleep(0.4)` }

  /** Writes a report that holds nothing, as a draft or as the reversal of another one. */
  const writeReport = async (tx: Tx, id: string, reversesId?: string) => {
    const values = {
      id,
      companyId: A,
      ownerId: ada.id,
      title: 'Late',
      currency: 'CHF',
      number: await nextNumber(tx, A, 'report'),
    }
    return tx.insert(report).values(reversesId ? { ...values, reversesId, state: 'reviewed', total: 0 } : values)
  }

  test('a report that its owner approves', async () => {
    const id = randomUUID()
    const late = await whileOpen(
      (tx) => writeReport(tx, id),
      (tx) =>
        tx
          .insert(approval)
          .values({ companyId: A, reportId: id, round: 1, level: 1, actorId: ada.id, decision: 'approved' })
          .returning(waiting),
    )
    expect(late).toBe('23503')
    expect(await superDb.$count(approval, eq(approval.reportId, id))).toBe(0)
  })

  test('a reversal that an expense joins, or that a line is added to', async () => {
    const { id } = await seedReport(superDb, A, ada.id, { state: 'reviewed', expenses: [{}] })
    const other = await seedReport(superDb, A, ada.id, { state: 'reviewed', expenses: [{}] })
    const loose = await seedExpense(superDb, A, ada.id)
    // The ids of a reversal are made by the client, so they can be known before it is committed.
    let reversalId = ''
    let expenseId = ''
    const open = (originalId: string) => async (tx: Tx) => {
      reversalId = await reverse(tx, originalId)
      const [row] = await tx.select().from(expense).where(eq(expense.reportId, reversalId))
      expenseId = row?.id ?? ''
    }
    const purchase = { ...PURCHASE, companyId: A, ownerId: ada.id }
    expect(
      await whileOpen(open(id), (tx) =>
        tx
          .insert(expense)
          .values({ ...purchase, reportId: reversalId })
          .returning(waiting),
      ),
    ).toBe('23503')
    expect(await superDb.$count(expense, eq(expense.reportId, reversalId))).toBe(1)

    // The same for an expense that takes back one that the original does not hold.
    const again = await seedReport(superDb, A, ada.id, { state: 'reviewed', expenses: [{}] })
    const takesBack = { kind: 'reversal', reversesId: loose, amount: -4650, companyAmount: -4650 } as const
    expect(
      await whileOpen(open(again.id), (tx) =>
        tx
          .insert(expense)
          .values({ ...purchase, ...takesBack, reportId: reversalId })
          .returning(waiting),
      ),
    ).toBe('23503')
    expect(await superDb.$count(expense, eq(expense.reversesId, loose))).toBe(0)

    const line = { companyId: A, position: 2, vatRate: 0, gross: 777, vat: 0, bookedGross: 777 }
    expect(
      await whileOpen(open(other.id), (tx) =>
        tx
          .insert(expenseLine)
          .values({ ...line, expenseId })
          .returning(waiting),
      ),
    ).toBe('23503')
    expect(await superDb.$count(expenseLine, eq(expenseLine.expenseId, expenseId))).toBe(1)

    // The same for rows that exist and are moved there.
    const third = await seedReport(superDb, A, ada.id, { state: 'reviewed', expenses: [{}] })
    expect(
      await whileOpen(open(third.id), (tx) =>
        tx.update(expense).set({ reportId: reversalId }).where(eq(expense.id, loose)).returning(waiting),
      ),
    ).toBe('23503')
    const fourth = await seedReport(superDb, A, ada.id, { state: 'reviewed', expenses: [{}] })
    expect(
      await whileOpen(open(fourth.id), (tx) =>
        tx
          .update(expenseLine)
          .set({ expenseId, position: 2 })
          .where(eq(expenseLine.expenseId, loose))
          .returning(waiting),
      ),
    ).toBe('23503')
  })

  test('a tax and a trip of an expense', async () => {
    const vehicleId = await seedVehicle(superDb, A, ada.id)
    let expenseId = ''
    const open = async (tx: Tx) => {
      expenseId = randomUUID()
      await tx.insert(expense).values({ id: expenseId, companyId: A, ownerId: ada.id, kind: 'mileage' })
    }
    const tax = { companyId: A, position: 1, label: 'City tax', amount: 1 }
    expect(
      await whileOpen(open, (tx) =>
        tx
          .insert(expenseTax)
          .values({ ...tax, expenseId })
          .returning(waiting),
      ),
    ).toBe('23503')
    const trip = { companyId: A, ownerId: ada.id, vehicleId, fromPlace: 'Geneva', toPlace: 'Lausanne', metres: 1 }
    const rule = { year: 2026, ruleSource: 'country', ruleFrom: '2026-01-01' } as const
    expect(
      await whileOpen(open, (tx) =>
        tx
          .insert(mileageTrip)
          .values({ ...trip, ...rule, expenseId })
          .returning(waiting),
      ),
    ).toBe('23503')
  })

  test('a reversal that is reversed', async () => {
    const { id } = await seedReport(superDb, A, ada.id, { state: 'reviewed', expenses: [] })
    const [first, second] = [randomUUID(), randomUUID()]
    const values = { companyId: A, ownerId: ada.id, title: 'Late', currency: 'CHF' }
    const late = await whileOpen(
      (tx) => writeReport(tx, first, id),
      // Its number is not from the counter, which the first transaction holds.
      (tx) =>
        tx
          .insert(report)
          .values({ ...values, id: second, number: 1_000_000, state: 'reviewed', total: 0, reversesId: first })
          .returning(waiting),
    )
    expect(late).toBe('23503')
    expect(await superDb.$count(report, eq(report.reversesId, first))).toBe(0)
  })
})

test('a report of 300 expenses is submitted, reviewed and reversed in well under a second each', async () => {
  const { id, approverIds } = await seedReport(superDb, A, ada.id, { state: 'draft', expenses: [] })
  const total = 300 * 4650
  await superDb.transaction(async (tx) => {
    // Those of the report, among many others that a missing index would make it read each time.
    await tx.execute(sql`
      insert into app.expense (company_id, owner_id, report_id, kind, currency, currency_digits, amount, company_amount)
      select ${A}, ${ada.id}, case when n <= 300 then ${id}::uuid end, 'purchase', 'CHF', 2, 4650, 4650
      from generate_series(1, 6000) as n`)
    await tx.execute(sql`
      insert into app.expense_line (company_id, expense_id, position, vat_rate, gross, vat)
      select e.company_id, e.id, 1, 810, 4650, 348 from app.expense as e
      where e.company_id = ${A} and not exists (select from app.expense_line as l where l.expense_id = e.id)`)
  })
  // The server does this by itself, within a minute of so many new rows.
  await superDb.execute(sql`analyze app.expense, app.expense_line`)
  const inMs = async (change: (tx: Tx) => Promise<unknown>) => {
    const start = performance.now()
    await inA(change)
    return performance.now() - start
  }

  const submitted = await inMs(async (tx) => {
    await lockReports(tx, [id])
    await tx.update(expense).set({ lockedAt: new Date() }).where(eq(expense.reportId, id))
    await seedSubmission(tx, { companyId: A, reportId: id, round: 1, total })
    await tx.update(report).set({ state: 'submitted', total }).where(eq(report.id, id))
  })
  await seedApproval(superDb, { companyId: A, reportId: id, level: 1, actorId: approverIds[0] })
  await superDb.update(report).set({ state: 'approved' }).where(eq(report.id, id))
  const reviewed = await inMs(async (tx) => {
    await lockReports(tx, [id])
    const ofReport = tx.select({ id: expense.id }).from(expense).where(eq(expense.reportId, id))
    await tx.update(expenseLine).set(BOOKED).where(inArray(expenseLine.expenseId, ofReport))
    await tx.update(report).set({ state: 'reviewed' }).where(eq(report.id, id))
  })
  const reversalId = randomUUID()
  const reversed = await inMs(async (tx) => {
    const values = { companyId: A, ownerId: ada.id, title: 'Reversal', currency: 'CHF', state: 'reviewed' } as const
    const number = await nextNumber(tx, A, 'report')
    await tx.insert(report).values({ ...values, id: reversalId, number, total: -total, reversesId: id })
    await tx.execute(sql`
      insert into app.expense (company_id, owner_id, report_id, kind, reverses_id, currency, currency_digits, amount,
        company_amount)
      select company_id, owner_id, ${reversalId}, 'reversal', id, currency, currency_digits, -amount, -company_amount
      from app.expense where report_id = ${id}`)
    await tx.execute(sql`
      insert into app.expense_line (company_id, expense_id, position, vat_rate, gross, vat, booked_gross, booked_vat,
        booked_recoverable, booked_percent, booked_account, booked_account_name, booked_vat_account,
        booked_vat_account_name)
      select l.company_id, e.id, l.position, l.vat_rate, -l.gross, -l.vat, -l.booked_gross, -l.booked_vat,
        -l.booked_recoverable, l.booked_percent, l.booked_account, l.booked_account_name, l.booked_vat_account,
        l.booked_vat_account_name
      from app.expense as e join app.expense_line as l on l.expense_id = e.reverses_id
      where e.report_id = ${reversalId}`)
  })
  expect(await superDb.$count(expense, eq(expense.reportId, reversalId))).toBe(300)
  expect(Math.max(submitted, reviewed, reversed)).toBeLessThan(1000)
})

test('locked rows come in the order of their ids, without those of another company', async () => {
  const drafts = await Promise.all(
    [1, 2, 3].map(() => seedReport(superDb, A, ada.id, { state: 'draft', expenses: [{}] })),
  )
  const other = await seedReport(superDb, B, ada.id, { state: 'draft', expenses: [{}] })
  const ids = drafts.map((draft) => draft.id)
  const expenseIds = drafts.flatMap((draft) => draft.expenseIds)
  await inA(async (tx) => {
    expect((await lockReports(tx, [...ids, other.id])).map((row) => row.id)).toEqual([...ids].sort())
    expect((await lockExpenses(tx, [...expenseIds, ...other.expenseIds])).map((row) => row.id)).toEqual(
      [...expenseIds].sort(),
    )
    expect(await lockReports(tx, [])).toEqual([])
  })
})

test('a hundred numbers taken at once are 1 to 100', async () => {
  const company = await insertCompany(superDb, 'Numbers')
  const take = (count?: number) => withCompany(db, company, (tx) => nextNumber(tx, company, 'entry', count))
  const taken = await Promise.all(Array.from({ length: 100 }, () => take()))
  expect(taken.sort((a, b) => a - b)).toEqual(Array.from({ length: 100 }, (_, index) => index + 1))

  // Several at once, then a transaction that is undone: no number is skipped.
  expect(await take(5)).toBe(101)
  const undone = withCompany(db, company, async (tx) => {
    expect(await nextNumber(tx, company, 'entry', 3)).toBe(106)
    throw new Error('The request failed')
  })
  await expect(undone).rejects.toThrow('The request failed')
  expect(await take()).toBe(106)
  expect(await withCompany(db, company, (tx) => nextNumber(tx, company, 'export'))).toBe(1)
  expect(await superDb.select().from(counter).where(eq(counter.companyId, company))).toHaveLength(2)
  for (const count of [0, -1, 1.5]) await expect(take(count)).rejects.toThrow('Not a count of numbers')
})

test('a change of a setting keeps its values, and the activity log its SHA-256', async () => {
  const change = { companyId: B, actorId: bob.id, area: 'approval', before: null, after: { above: 50_000 } } as const
  await withCompany(db, B, (tx) => recordSettingChange(tx, { audit }, change))
  const [row] = await superDb.select().from(settingChange).where(eq(settingChange.companyId, B))
  if (!row) throw new Error('The change was not kept')
  expect(row).toMatchObject({ ...change, targetId: null })
  const [event] = await superDb.select().from(auditEvent).where(eq(auditEvent.companyId, B))
  const sha256 = createHash('sha256').update(settingChangeText(row), 'utf8').digest('hex')
  expect(event).toMatchObject({
    actorId: bob.id,
    action: 'settings.changed',
    targetId: row.id,
    data: { sha256 },
  })
  expect(JSON.stringify(event)).not.toContain('50000')
  const failing = withCompany(db, B, async (tx) => {
    await recordSettingChange(tx, { audit }, { ...change, targetId: randomUUID() })
    throw new Error('The request failed')
  })
  await expect(failing).rejects.toThrow('The request failed')
  expect(await superDb.$count(settingChange, eq(settingChange.companyId, B))).toBe(1)
})

test('exchange rates are the same for every company, and are never changed', async () => {
  const rate = { source: 'ecb', day: '2026-12-24', currency: 'CHF', perEuro: '0.9249' } as const
  await inA((tx) => tx.insert(exchangeRate).values(rate))
  const [seenByB] = await withCompany(db, B, (tx) => tx.select().from(exchangeRate))
  expect(seenByB).toMatchObject({ ...rate, perEuro: '0.9249000000' })
  await expect(inA((tx) => tx.update(exchangeRate).set({ perEuro: '1' }))).rejects.toMatchObject(denied)
  await expect(inA((tx) => tx.insert(exchangeRate).values(rate))).rejects.toMatchObject(refusedWith('23505'))
  await expect(inA((tx) => tx.insert(exchangeRate).values({ ...rate, source: 'ec-monthly' }))).rejects.toMatchObject(
    refusedWith('23514'),
  )
})

test('an active category has its name to itself, and an archived one gives it back', async () => {
  const add = (companyId: string, name: string) => seedCategory(superDb, companyId, { name })
  const first = await add(A, 'Hotel')
  await expect(add(A, 'hotel')).rejects.toMatchObject(refusedWith('23505'))
  await add(B, 'Hotel')
  await superDb.update(category).set({ archivedAt: new Date() }).where(eq(category.id, first))
  await add(A, 'hotel')
})

test('a category has one of the kinds that a reading gives, or none', async () => {
  const checks = await superDb.execute<{ definition: string }>(sql`
    select pg_get_constraintdef(oid) as definition from pg_constraint
    where conrelid = 'app.category'::regclass and conname = 'category_kind_check'`)
  const kinds = [...(checks.rows[0]?.definition ?? '').matchAll(/'([^']+)'/g)].map((match) => match[1])
  expect(kinds).toEqual([...EXPENSE_KINDS])

  const id = await seedCategory(superDb, A, { kind: 'public-transport' })
  await inA((tx) => tx.update(category).set({ kind: null }).where(eq(category.id, id)))
  await expect(superDb.execute(sql`update app.category set kind = 'gifts' where id = ${id}`)).rejects.toMatchObject(
    refusedWith('23514'),
  )
})

describe('the policy', () => {
  let company: string
  let teamId: string
  let categoryId: string
  type Amount = Partial<typeof policyAmount.$inferInsert>

  beforeAll(async () => {
    company = await insertCompany(superDb, 'Policy')
    teamId = randomUUID()
    await superDb.insert(team).values({ id: teamId, companyId: company, name: 'Sales' })
    categoryId = await seedCategory(superDb, company)
  })

  const inPolicy = <T>(change: (tx: Tx) => Promise<T>) => withCompany(db, company, change)
  const add = (values: Amount) =>
    outcomeOf(
      inPolicy((tx) =>
        tx.insert(policyAmount).values({ companyId: company, subject: 'night', amount: 100, ...values }),
      ),
    )
  const geneva = { country: 'CH', city: 'Geneva', cityKey: 'GENEVA', cityId: 2660646 }

  test('exists once, and a rule that is on has its number', async () => {
    const change = (values: Partial<typeof policy.$inferInsert>) =>
      outcomeOf(inPolicy((tx) => tx.update(policy).set(values)))
    await inPolicy((tx) => tx.insert(policy).values({ companyId: company }))
    expect(await outcomeOf(inPolicy((tx) => tx.insert(policy).values({ companyId: company })))).toBe('23505')
    const refused: Partial<typeof policy.$inferInsert>[] = [
      ...[
        { longFlightLevel: 'warn' as const },
        { shortFlightLevel: 'inform' as const, shortFlightClass: 'first' as const },
      ],
      ...[{ trainLevel: 'inform' as const }, { receiptLevel: 'inform' as const }, { delayLevel: 'inform' as const }],
      ...[{ hotelBookingLevel: 'inform' as const }, { city: 'Geneva' }, { cityId: 1 }, { neverPaid: [''] }],
      { longFlightFromKm: 0 },
    ]
    for (const values of refused) expect(await change(values), JSON.stringify(values)).toBe('23514')
    expect(await change({ longFlightLevel: 'warn', longFlightDays: 30 })).toBe('ok')
    // A ticket is bought already, and what is only read cannot warn.
    for (const column of ['long_flight_level', 'short_flight_level', 'hotel_booking_level', 'train_level']) {
      const block = sql`update app.policy set ${sql.identifier(column)} = 'block' where company_id = ${company}`
      expect(await outcomeOf(superDb.execute(block)), column).toBe('23514')
    }
    expect(await outcomeOf(inPolicy((tx) => tx.delete(policy)))).toBe('42501')
  })

  test('has one amount for each place, and a team one of its own', async () => {
    const steps: [Amount, string][] = [
      ...([
        [{}, 'ok'],
        [{}, '23505'],
        [{ teamId }, 'ok'],
        [{ teamId }, '23505'],
      ] as [Amount, string][]),
      ...([
        [{ country: 'CH' }, 'ok'],
        [{ country: 'CH' }, '23505'],
        [geneva, 'ok'],
      ] as [Amount, string][]),
      // The same city under another name, and another city of that name.
      [{ ...geneva, city: 'Genève', cityKey: 'GENEVE' }, '23505'],
      [{ ...geneva, cityId: 5 }, 'ok'],
      [{ ...geneva, teamId }, 'ok'],
    ]
    for (const [values, outcome] of steps) expect(await add(values), JSON.stringify(values)).toBe(outcome)
  })

  test('has no amount that says too little, or something that does not belong together', async () => {
    const limit = { subject: 'limit', categoryId, unit: 'month' } as const
    const refused: Amount[] = [
      ...[{ amount: null }, { amount: -1 }, { country: 'ch' }, { cityId: 7 }, { city: 'Bern', cityKey: 'BERN' }],
      ...[{ country: 'CH', city: 'Bern' }, { level: 'warn' as const }, { categoryId }, { unit: 'day' as const }],
      ...[
        { ...limit, unit: null },
        { ...limit, categoryId: null },
        { ...limit, country: 'CH' },
      ],
      // The level of a team is that of everybody, and a limit for one expense that warns is a rule.
      ...[
        { ...limit, teamId, level: 'warn' as const },
        { ...limit, unit: 'expense' as const, level: 'warn' as const },
      ],
      ...[{ subject: 'long-flight' as const, teamId }, { travelClass: 'first' as const }],
      { subject: 'long-flight', amount: null, travelClass: 'business' },
    ]
    for (const values of refused) expect(await add(values), JSON.stringify(values)).toBe('23514')
    expect(await add({ ...limit, level: 'block' })).toBe('ok')
    expect(await add({ ...limit, unit: 'expense', level: 'inform' })).toBe('ok')
    expect(await add({ subject: 'long-flight', teamId, amount: null, travelClass: 'business' })).toBe('ok')
  })

  test('asks facts of a purchase, and none of a trip', async () => {
    const seed = (values: ExpenseInput) => outcomeOf(seedExpense(superDb, A, ada.id, values))
    expect(await seed({ city: 'Paris', cityId: 2988507, nights: 2, people: 1, meal: 'dinner' })).toBe('ok')
    expect(await seed({ travelsBy: 'flight', fromCity: 'Geneva', toCity: 'Paris', departsOn: '2099-01-01' })).toBe('ok')
    const refused: ExpenseInput[] = [
      ...[{ nights: 0 }, { people: 0 }, { cityId: 1 }, { toCityId: 1 }, { fromCityId: 1 }, { distanceKm: -1 }],
      { kind: 'mileage', city: 'Paris' },
    ]
    for (const values of refused) expect(await seed(values), JSON.stringify(values)).toBe('23514')
  })

  test('leaves findings that warn or block', async () => {
    const expenseId = await seedExpense(superDb, A, ada.id)
    const found = { companyId: A, expenseId, round: 1 }
    for (const kind of ['policy-amount', 'policy-booking'] as const) {
      expect(await outcomeOf(inA((tx) => tx.insert(ruleFinding).values({ ...found, kind, level: 'warn' })))).toBe('ok')
    }
    const informs = sql`insert into app.rule_finding (company_id, expense_id, round, kind, level)
      values (${A}, ${expenseId}, 1, 'policy-amount', 'inform')`
    expect(await outcomeOf(inA((tx) => tx.execute(informs)))).toBe('23514')
  })

  test('has its sums from an index', async () => {
    const plan = await inA(async (tx) => {
      await tx.execute(sql`set local enable_seqscan = off`)
      return tx.execute(sql`explain select sum(company_amount) from app.expense
        where company_id = ${A} and owner_id = ${ada.id} and category_id = ${randomUUID()}
          and spent_on between '2026-01-01' and '2026-12-31' and withdrawn_at is null and kind <> 'reversal'`)
    })
    expect(JSON.stringify(plan.rows)).toContain('expense_spent_idx')
  })
})
