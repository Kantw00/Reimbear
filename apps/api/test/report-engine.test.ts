import { createHash, randomUUID } from 'node:crypto'
import type { ReportAction, ReportState, Role } from '@reimbear/core'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { canonicalJson } from '../src/audit/canonical-json.ts'
import { membership } from '../src/db/auth-schema.ts'
import { createDb, type Db, type Tx } from '../src/db/client.ts'
import {
  accountingSettings,
  approval,
  expense,
  notice,
  personSettings,
  report,
  reportStep,
  reportSubmission,
} from '../src/db/expense-schema.ts'
import { auditEvent } from '../src/db/schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import type { Deps } from '../src/deps.ts'
import { approversFor } from '../src/reports/access.ts'
import { moveReport } from '../src/reports/engine.ts'
import type { Actor } from '../src/reports/shapes.ts'
import { seedApproval, seedManager, seedReport, seedSubmission } from './support/expenses.ts'
import { insertCompany, insertMember, insertPerson } from './support/identity-rows.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { startTestServer } from './support/server.ts'

type Move = Parameters<typeof moveReport>[2]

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

/** Every test has a company of its own. Olga makes the reports, and Marc is her manager. */
let company: string
let olga: string
let marc: string
let nina: string
let alan: string
let adam: string
let eli: string

beforeEach(async () => {
  company = await insertCompany(superDb, 'Acme')
  olga = await join('Olga', ['employee'])
  marc = await join('Marc', ['manager'])
  nina = await join('Nina', ['manager'])
  alan = await join('Alan', ['accountant'])
  adam = await join('Adam', ['admin'])
  eli = await join('Eli', ['employee'])
  await seedManager(superDb, company, olga, marc)
})

async function join(name: string, roles: Role[]): Promise<string> {
  const { id } = await insertPerson(superDb, name)
  await insertMember(superDb, company, id, roles)
  return id
}

const setRoles = (userId: string, roles: Role[]) => change(userId, { roles })
const remove = (userId: string) => change(userId, { removedAt: new Date() })
const change = (userId: string, values: Partial<typeof membership.$inferInsert>) =>
  superDb
    .update(membership)
    .set(values)
    .where(and(eq(membership.companyId, company), eq(membership.userId, userId)))

const chooseSecond = (secondApproverId: string | null, secondApprovalAbove: number | null = 0) =>
  superDb.insert(accountingSettings).values({ companyId: company, secondApproverId, secondApprovalAbove })

/** Gives a person a substitute, absent now, or a year ago. */
const goAway = (userId: string, substituteId: string, when: 'now' | 'last year' = 'now') => {
  const year = new Date().getFullYear()
  const days =
    when === 'now'
      ? { substituteFrom: `${year - 1}-01-01`, substituteUntil: `${year + 1}-12-31` }
      : { substituteFrom: `${year - 1}-01-01`, substituteUntil: `${year - 1}-01-31` }
  return superDb.insert(personSettings).values({ companyId: company, userId, substituteId, ...days })
}

/** A report of Olga in a state. At level 2, Marc has approved it. */
async function reportIn(state: ReportState, options: { level?: 1 | 2; ownerId?: string } = {}): Promise<string> {
  const { level = 1, ownerId = olga } = options
  const seeded = await seedReport(superDb, company, ownerId, {
    state,
    expenses: [{ amount: 4650 }],
    needsSecond: level === 2,
  })
  if (level === 2 && state === 'submitted') {
    await seedApproval(superDb, { companyId: company, reportId: seeded.id, level: 1, actorId: marc })
    await superDb.update(report).set({ level: 2 }).where(eq(report.id, seeded.id))
  }
  return seeded.id
}

/** What the routes do before a report is submitted. */
async function prepare(reportId: string, round = 1): Promise<void> {
  await superDb.update(expense).set({ lockedAt: new Date() }).where(eq(expense.reportId, reportId))
  await seedSubmission(superDb, { companyId: company, reportId, round, total: 4650 })
}

const move = (reportId: string, action: ReportAction, by: Actor, more: Partial<Move> = {}) =>
  withCompany(deps.db, company, (tx) => moveReport(tx, deps, { companyId: company, reportId, action, by, ...more }))

const owner = (userId = olga): Actor => ({ as: 'owner', userId })
const approver = (userId = marc, actingFor: string | null = null): Actor => ({ as: 'approver', userId, actingFor })
const accountant = (userId = alan): Actor => ({ as: 'accountant', userId })
const totals = { total: 4650, paidOut: 4650 }

/** Everything that a move can write about the company. */
async function written() {
  const ofCompany = <Row extends { companyId: string }>(rows: Row[]) => rows.filter((r) => r.companyId === company)
  return {
    reports: ofCompany(await superDb.select().from(report)),
    steps: ofCompany(await superDb.select().from(reportStep)),
    approvals: ofCompany(await superDb.select().from(approval)),
    notices: ofCompany(await superDb.select().from(notice)),
    events: ofCompany(await superDb.select().from(auditEvent).orderBy(auditEvent.seq)),
  }
}

async function expectRefused(attempt: () => Promise<unknown>, statusCode: number, code: string): Promise<void> {
  const before = await written()
  await expect(attempt()).rejects.toMatchObject({ statusCode, code })
  expect(await written()).toEqual(before)
}

/** The one report of the company, its last step, and who was told what. */
async function outcome() {
  const { reports, steps, approvals, notices, events } = await written()
  const names = new Map([
    [olga, 'olga'],
    [marc, 'marc'],
    [nina, 'nina'],
    [alan, 'alan'],
    [adam, 'adam'],
    [eli, 'eli'],
  ])
  return {
    row: reports[0],
    step: steps.sort((a, b) => a.at.getTime() - b.at.getTime()).at(-1),
    approvals,
    told: notices.map(({ kind, userId }) => `${kind}: ${names.get(userId)}`).sort(),
    notices,
    event: events.at(-1),
    events: events.length,
  }
}

const sentSha256 = createHash('sha256')
  .update(canonicalJson({ expenses: [] }))
  .digest('hex')
const time = expect.any(Date)
const NEVER = { submittedAt: null, approvedAt: null, reviewedAt: null, exportedAt: null, reimbursedAt: null }

describe('what may happen to a report', () => {
  test('its owner submits it: those who can approve are told', async () => {
    const id = await reportIn('draft')
    await prepare(id)
    const returned = await move(id, 'submit', owner(), { version: 1, totals })
    const { row, step, told, event, events } = await outcome()
    expect(row).toMatchObject({ ...NEVER, state: 'submitted', level: 1, round: 1, version: 2, submittedAt: time })
    expect(row).toMatchObject({ total: 4650, needsSecond: false })
    expect(returned).toEqual(row)
    expect(step).toMatchObject({ action: 'submit', fromState: 'draft', toState: 'submitted', round: 1, actorId: olga })
    expect(told).toEqual(['report-submitted: marc'])
    expect(event).toMatchObject({ action: 'report.submit', actorId: olga, targetId: id })
    expect(event?.data).toEqual({ round: 1, level: 1, sha256: sentSha256 })
    expect(events).toBe(1)
  })

  test('its owner withdraws it: nobody is told', async () => {
    const id = await reportIn('submitted')
    await move(id, 'withdraw', owner(), { version: 1 })
    const { row, step, told, event } = await outcome()
    expect(row).toMatchObject({ ...NEVER, state: 'draft', level: 1, round: 2, version: 2 })
    expect(step).toMatchObject({ action: 'withdraw', fromState: 'submitted', toState: 'draft', round: 1 })
    expect(told).toEqual([])
    expect(event).toMatchObject({ action: 'report.withdraw', actorId: olga, data: { round: 1, level: 1 } })
  })

  test('its only approval: the owner and the accountants are told', async () => {
    const id = await reportIn('submitted')
    await move(id, 'approve', approver(), { version: 1, reason: ' Fine. ' })
    const { row, step, approvals, told, event } = await outcome()
    expect(row).toMatchObject({ ...NEVER, state: 'approved', level: 1, round: 1, submittedAt: time, approvedAt: time })
    expect(step).toMatchObject({ action: 'approve', fromState: 'submitted', toState: 'approved', reason: 'Fine.' })
    expect(approvals).toHaveLength(1)
    expect(approvals[0]).toMatchObject({
      reportId: id,
      round: 1,
      level: 1,
      actorId: marc,
      actingForId: null,
      decision: 'approved',
      reason: 'Fine.',
    })
    expect(told).toEqual(['report-approved: olga', 'report-to-review: alan'])
    expect(event).toMatchObject({ action: 'report.approve', actorId: marc })
    expect(event?.data).toEqual({ round: 1, level: 1, sha256: sentSha256 })
  })

  test('the first of two approvals: the approver of level 2 is told', async () => {
    await chooseSecond(nina)
    const id = await reportIn('draft')
    await prepare(id)
    await move(id, 'submit', owner(), { totals })
    await superDb.delete(notice).where(eq(notice.companyId, company))
    await move(id, 'approve', approver())
    const { row, step, approvals, told, event } = await outcome()
    expect(row).toMatchObject({ state: 'submitted', level: 2, round: 1, needsSecond: true, approvedAt: null })
    expect(step).toMatchObject({ action: 'approve', fromState: 'submitted', toState: 'submitted', actorId: marc })
    expect(approvals.map(({ level }) => level)).toEqual([1])
    expect(told).toEqual(['report-submitted: nina'])
    expect(event?.data).toMatchObject({ level: 1 })
  })

  test('the second approval', async () => {
    await chooseSecond(nina)
    const id = await reportIn('submitted', { level: 2 })
    await move(id, 'approve', approver(nina))
    const { row, approvals, told, event } = await outcome()
    expect(row).toMatchObject({ state: 'approved', level: 2, approvedAt: time })
    expect(approvals.map(({ level, actorId }) => [level, actorId]).sort()).toEqual([
      [1, marc],
      [2, nina],
    ])
    expect(told).toEqual(['report-approved: olga', 'report-to-review: alan'])
    expect(event?.data).toMatchObject({ level: 2 })
  })

  test.each([
    { action: 'refuse', level: 1, decision: 'refused' },
    { action: 'refuse', level: 2, decision: 'refused' },
    { action: 'ask-correction', level: 1, decision: 'correction' },
    { action: 'ask-correction', level: 2, decision: 'correction' },
  ] as const)('$action at level $level: the owner is told', async ({ action, level, decision }) => {
    await chooseSecond(nina)
    const id = await reportIn('submitted', { level })
    const by = level === 1 ? marc : nina
    await move(id, action, approver(by), { reason: 'The hotel is missing.' })
    const { row, step, approvals, told, notices, event } = await outcome()
    expect(row).toMatchObject({ ...NEVER, state: 'draft', level: 1, round: 2 })
    expect(step).toMatchObject({ action, fromState: 'submitted', toState: 'draft', round: 1, actorId: by })
    expect(step?.reason).toBe('The hotel is missing.')
    expect(approvals.find((row) => row.level === level)).toMatchObject({
      round: 1,
      actorId: by,
      decision,
      reason: 'The hotel is missing.',
    })
    expect(told).toEqual(['report-returned: olga'])
    expect(notices[0]).toMatchObject({ reportId: id, data: { action, round: '1' } })
    expect(event).toMatchObject({ action: `report.${action}` })
    expect(JSON.stringify([event?.data, notices[0]?.data])).not.toContain('hotel')
  })

  test('accounting returns it: the owner and whoever approved are told', async () => {
    const id = await reportIn('approved', { level: 2 })
    await move(id, 'return', accountant(), { reason: 'Another year.' })
    const { row, step, told, notices, event } = await outcome()
    expect(row).toMatchObject({ ...NEVER, state: 'draft', level: 1, round: 2 })
    expect(step).toMatchObject({ action: 'return', fromState: 'approved', toState: 'draft', reason: 'Another year.' })
    expect(told).toEqual(['report-returned: marc', 'report-returned: nina', 'report-returned: olga'])
    // It is not theirs to correct, and what they read says so.
    const toApprovers = notices.filter(({ data }) => (data as { approved?: string }).approved === 'true')
    expect(toApprovers.map(({ userId }) => userId).sort()).toEqual([marc, nina].sort())
    expect(event).toMatchObject({ action: 'report.return', actorId: alan })
  })

  test.each([
    { from: 'reviewed', action: 'export', as: 'exporter', to: 'exported', time: 'exportedAt', told: [] },
    // Whoever closes the payment tells its owner, once for all the reports in it.
    { from: 'exported', action: 'reimburse', as: 'payer', to: 'reimbursed', time: 'reimbursedAt', told: [] },
  ] as const)('$action', async ({ from, action, as, to, time: column, told }) => {
    const id = await reportIn(from)
    const { reports } = await written()
    await move(id, action, { as, userId: alan })
    const after = await outcome()
    expect(after.row).toEqual({ ...reports[0], state: to, version: 2, [column]: time })
    expect(after.step).toMatchObject({ action, fromState: from, toState: to, actorId: alan })
    expect(after.told).toEqual(told)
    expect(after.event).toMatchObject({ action: `report.${action}`, actorId: alan, data: { round: 1, level: 1 } })
  })
})

describe('the review', () => {
  /** An approved report whose lines are booked, as the review leaves them just before. */
  async function booked(ownerId = olga): Promise<string> {
    const id = await reportIn('approved', { ownerId })
    await superDb.$client.query(
      `update app.expense_line set booked_gross = gross, booked_vat = vat, booked_recoverable = vat,
         booked_percent = 100, booked_account = '5820', booked_account_name = 'Meals', booked_vat_account = '1171',
         booked_vat_account_name = 'VAT'
       where expense_id in (select id from app.expense where report_id = $1)`,
      [id],
    )
    return id
  }

  test('tells nobody', async () => {
    const id = await booked()
    await move(id, 'review', accountant())
    const { row, step, told, event } = await outcome()
    expect(row).toMatchObject({ state: 'reviewed', round: 1, approvedAt: time, reviewedAt: time, exportedAt: null })
    expect(step).toMatchObject({ action: 'review', fromState: 'approved', toState: 'reviewed', actorId: alan })
    expect(told).toEqual([])
    expect(event).toMatchObject({ action: 'report.review' })
    expect(event?.data).toEqual({ round: 1, level: 1, sha256: sentSha256 })
  })

  test('of their own report by an accountant is written as such', async () => {
    const id = await booked(alan)
    await move(id, 'review', accountant(alan))
    expect((await outcome()).event?.data).toMatchObject({ own: true })
  })
})

const ACTORS: Record<ReportAction, () => Actor> = {
  submit: owner,
  withdraw: owner,
  approve: approver,
  refuse: approver,
  'ask-correction': approver,
  return: accountant,
  review: accountant,
  export: () => ({ as: 'exporter', userId: alan }),
  reimburse: () => ({ as: 'payer', userId: alan }),
}
const ACTIONS = Object.keys(ACTORS) as ReportAction[]
const CODES: Record<ReportAction, string> = {
  submit: 'REPORT_NOT_DRAFT',
  withdraw: 'ALREADY_DECIDED',
  approve: 'ALREADY_DECIDED',
  refuse: 'ALREADY_DECIDED',
  'ask-correction': 'ALREADY_DECIDED',
  return: 'REPORT_NOT_APPROVED',
  review: 'REPORT_NOT_APPROVED',
  export: 'ALREADY_EXPORTED',
  reimburse: 'BATCH_CLOSED',
}
const ALLOWED: Record<ReportState, ReportAction[]> = {
  draft: ['submit'],
  submitted: ['withdraw', 'approve', 'refuse', 'ask-correction'],
  approved: ['return', 'review'],
  reviewed: ['export'],
  exported: ['reimburse'],
  reimbursed: [],
}
const STATES = Object.keys(ALLOWED) as ReportState[]

describe('what is refused writes nothing', () => {
  const more = { reason: 'A reason.', totals }

  test.each(STATES)('every other action on a report that is %s', async (state) => {
    const id = await reportIn(state)
    for (const action of ACTIONS.filter((each) => !ALLOWED[state].includes(each))) {
      const by = ACTORS[action]()
      // Marc has decided nothing yet on a draft, which is its owner's alone.
      const hidden = state === 'draft' && by.as === 'approver'
      const [status, code] = hidden ? ([404, 'NOT_FOUND'] as const) : ([409, CODES[action]] as const)
      await expectRefused(() => move(id, action, by, more), status, code)
    }
  })

  test('withdrawing after the first of two approvals', async () => {
    const id = await reportIn('submitted', { level: 2 })
    await expectRefused(() => move(id, 'withdraw', owner()), 409, 'ALREADY_DECIDED')
  })

  test.each(STATES.flatMap((state) => ALLOWED[state].map((action) => ({ state, action }))))(
    '$action from another version',
    async ({ state, action }) => {
      const id = await reportIn(state)
      for (const version of [0, 2]) {
        await expectRefused(() => move(id, action, ACTORS[action](), { ...more, version }), 409, 'CHANGED_MEANWHILE')
      }
    },
  )

  test.each(STATES.flatMap((state) => ALLOWED[state].map((action) => ({ state, action }))))(
    '$action in another capacity, even by the right person',
    async ({ state, action }) => {
      const id = await reportIn(state)
      const right = ACTORS[action]()
      for (const as of ['owner', 'accountant', 'exporter', 'payer'] as const) {
        if (as === right.as) continue
        await expectRefused(() => move(id, action, { as, userId: right.userId }, more), 403, 'FORBIDDEN')
      }
      if (right.as === 'approver') return
      await expectRefused(() => move(id, action, approver(right.userId), more), 403, 'FORBIDDEN')
    },
  )

  test('submitting or withdrawing for someone else', async () => {
    const draft = await reportIn('draft')
    await expectRefused(() => move(draft, 'submit', owner(marc), more), 404, 'NOT_FOUND')
    const sent = await reportIn('submitted')
    await expectRefused(() => move(sent, 'withdraw', owner(marc), more), 404, 'NOT_FOUND')
  })

  test('a decision by someone who cannot approve it now', async () => {
    const id = await reportIn('submitted')
    for (const userId of [olga, nina, alan, adam, eli]) {
      await expectRefused(() => move(id, 'approve', approver(userId)), 404, 'NOT_FOUND')
    }
    await expectRefused(() => move(id, 'approve', approver(marc, nina)), 404, 'NOT_FOUND')
  })

  test.each(STATES)('a decision on a report that is %s tells nothing to whoever has no part in it', async (state) => {
    const id = await reportIn(state)
    const strangers = state === 'draft' ? [nina, eli, adam, alan, marc] : [nina, eli, adam]
    for (const userId of strangers) {
      for (const version of [{}, { version: 1 }, { version: 7 }]) {
        await expectRefused(() => move(id, 'approve', approver(userId), version), 404, 'NOT_FOUND')
      }
    }
  })

  test('a decision that comes too late says so to whoever knows of the report', async () => {
    const id = await reportIn('approved')
    for (const userId of [marc, alan, olga]) {
      await expectRefused(() => move(id, 'approve', approver(userId), { version: 1 }), 409, 'ALREADY_DECIDED')
      await expectRefused(() => move(id, 'approve', approver(userId), { version: 7 }), 409, 'CHANGED_MEANWHILE')
    }
    // Once it is returned, Marc has decided on an earlier round, and Alan has not.
    await move(id, 'return', accountant(), { reason: 'Another year.' })
    await expectRefused(() => move(id, 'approve', approver(marc)), 409, 'ALREADY_DECIDED')
    await expectRefused(() => move(id, 'approve', approver(alan)), 404, 'NOT_FOUND')
    await remove(marc)
    await expectRefused(() => move(id, 'approve', approver(marc)), 404, 'NOT_FOUND')
  })

  test.each([
    { state: 'draft', action: 'submit' },
    { state: 'approved', action: 'return' },
    { state: 'reviewed', action: 'export' },
    { state: 'exported', action: 'reimburse' },
  ] as const)('$action by someone who lost the right meanwhile', async ({ state, action }) => {
    const id = await reportIn(state)
    const by = ACTORS[action]()
    if (by.as !== 'owner') {
      await setRoles(by.userId, ['manager', 'admin'])
      await expectRefused(() => move(id, action, by, more), 403, 'FORBIDDEN')
    }
    await setRoles(by.userId, ['accountant'])
    await remove(by.userId)
    await expectRefused(() => move(id, action, by, more), 404, 'NOT_FOUND')
  })

  test.each([
    { state: 'submitted', action: 'refuse' },
    { state: 'submitted', action: 'ask-correction' },
    { state: 'approved', action: 'return' },
  ] as const)('$action without a reason', async ({ state, action }) => {
    const id = await reportIn(state)
    for (const without of [{}, { reason: '' }, { reason: ' \n' }]) {
      await expectRefused(() => move(id, action, ACTORS[action](), without), 422, 'REASON_REQUIRED')
    }
    await expectRefused(() => move(id, action, ACTORS[action](), { reason: 'é'.repeat(1001) }), 400, 'INVALID_REQUEST')
  })

  test('a report that does not exist, or that another company has', async () => {
    const id = await reportIn('submitted')
    await expectRefused(() => move(randomUUID(), 'withdraw', owner()), 404, 'NOT_FOUND')
    const bravo = await insertCompany(superDb, 'Bravo')
    await insertMember(superDb, bravo, olga, ['employee'])
    const attempt = () =>
      withCompany(deps.db, bravo, (tx) =>
        moveReport(tx, deps, { companyId: bravo, reportId: id, action: 'withdraw', by: owner() }),
      )
    await expectRefused(attempt, 404, 'NOT_FOUND')
  })
})

test('two companies with a report of the same id: only the one of the company moves', async () => {
  const id = await reportIn('submitted')
  const [acme] = (await written()).reports
  const bravo = await insertCompany(superDb, 'Bravo')
  await insertMember(superDb, bravo, olga, ['employee'])
  await superDb.insert(report).values({ id, companyId: bravo, ownerId: olga, number: 1, title: 'B', currency: 'CHF' })
  await seedSubmission(superDb, { companyId: bravo, reportId: id, round: 1, total: 4650 })
  const moved = await withCompany(deps.db, bravo, (tx) =>
    moveReport(tx, deps, { companyId: bravo, reportId: id, action: 'submit', by: owner(), totals }),
  )
  expect(moved).toMatchObject({ companyId: bravo, state: 'submitted' })
  expect((await written()).reports).toEqual([acme])
})

describe('a second approval', () => {
  test.each([
    { above: null, paidOut: 4650, needed: false },
    { above: 4650, paidOut: 4650, needed: false },
    { above: 4649, paidOut: 4650, needed: true },
    { above: 0, paidOut: 4650, needed: true },
  ])('above $above, a report that pays out $paidOut: $needed, whatever its total', async (row) => {
    const { above, paidOut, needed } = row
    await chooseSecond(nina, above)
    const id = await reportIn('draft')
    await prepare(id)
    const moved = await move(id, 'submit', owner(), { totals: { total: -100, paidOut } })
    expect(moved).toMatchObject({ total: -100, needsSecond: needed })
  })

  test('is not given by the person who gave the first', async () => {
    await chooseSecond(marc)
    const id = await reportIn('submitted', { level: 2 })
    await expectRefused(() => move(id, 'approve', approver(marc)), 404, 'NOT_FOUND')
    await expect(move(id, 'approve', approver(nina))).resolves.toMatchObject({ state: 'approved' })
  })
})

describe('when nobody can approve', () => {
  beforeEach(() => remove(nina))

  test('the administrators are told at submission, the one who submits included', async () => {
    await remove(marc)
    await setRoles(olga, ['manager', 'admin'])
    const id = await reportIn('draft')
    // The rows of the test add approvers of their own, who are not part of this company.
    await superDb.$client.query(
      `update auth.membership set removed_at = now()
       where company_id = $1 and 'manager' = any (roles) and user_id <> $2`,
      [company, olga],
    )
    await prepare(id)
    await expect(move(id, 'submit', owner(), { totals })).resolves.toMatchObject({ state: 'submitted' })
    expect((await outcome()).told).toEqual(['nobody-can-approve: adam', 'nobody-can-approve: olga'])
  })

  test('the administrators are told after the first approval', async () => {
    const id = await reportIn('draft')
    await superDb.$client.query(
      `update auth.membership set removed_at = now()
       where company_id = $1 and 'manager' = any (roles) and user_id <> $2`,
      [company, marc],
    )
    await chooseSecond(null)
    await prepare(id)
    await move(id, 'submit', owner(), { totals })
    await expect(move(id, 'approve', approver())).resolves.toMatchObject({ state: 'submitted', level: 2 })
    expect((await outcome()).told).toEqual(['nobody-can-approve: adam', 'report-submitted: marc'])
  })
})

describe('who can approve is asked at the decision', () => {
  const askNow = async (id: string) =>
    withCompany(deps.db, company, async (tx) => {
      const [row] = await tx.select().from(report).where(eq(report.id, id))
      if (!row) throw new Error('The report was not found')
      return approversFor(tx, deps, row)
    })

  test('a manager removed since the submission: anyone else who can', async () => {
    const id = await reportIn('submitted')
    expect(await askNow(id)).toEqual({ approvers: [{ userId: marc, actingFor: null }], fallback: false })
    await remove(marc)
    expect(await askNow(id)).toEqual({ approvers: [{ userId: nina, actingFor: null }], fallback: true })
    await expectRefused(() => move(id, 'approve', approver(marc)), 404, 'NOT_FOUND')
    await expect(move(id, 'approve', approver(nina))).resolves.toMatchObject({ state: 'approved' })
  })

  test('a manager who lost the role', async () => {
    const id = await reportIn('submitted')
    await setRoles(marc, ['employee', 'accountant', 'admin'])
    await expectRefused(() => move(id, 'approve', approver(marc)), 404, 'NOT_FOUND')
  })

  test('a substitute, for the absent person, who is written down', async () => {
    await superDb.delete(personSettings).where(eq(personSettings.userId, marc))
    await goAway(marc, nina)
    const id = await reportIn('submitted')
    expect((await askNow(id)).approvers).toEqual([
      { userId: marc, actingFor: null },
      { userId: nina, actingFor: marc },
    ])
    await expectRefused(() => move(id, 'approve', approver(nina)), 404, 'NOT_FOUND')
    await move(id, 'approve', approver(nina, marc))
    const { approvals, event } = await outcome()
    expect(approvals).toMatchObject([{ actorId: nina, actingForId: marc }])
    expect(event?.data).toMatchObject({ actingFor: marc })
  })

  test('a substitute whose days are over', async () => {
    await goAway(marc, nina, 'last year')
    const id = await reportIn('submitted')
    await expectRefused(() => move(id, 'approve', approver(nina, marc)), 404, 'NOT_FOUND')
  })

  test.each(STATES.filter((state) => state !== 'submitted'))('nobody for a report that is %s', async (state) => {
    expect(await askNow(await reportIn(state))).toEqual({ approvers: [], fallback: false })
  })
})

test('a report goes back and is sent again: each round has its own approvals', async () => {
  const id = await reportIn('submitted')
  await move(id, 'refuse', approver(), { reason: 'No.' })
  await seedSubmission(superDb, { companyId: company, reportId: id, round: 2, total: 5000 })
  await move(id, 'submit', owner(), { totals: { total: 5000, paidOut: 5000 } })
  await move(id, 'approve', approver())
  const { row, approvals } = await outcome()
  expect(row).toMatchObject({ state: 'approved', round: 2, total: 5000, version: 4 })
  expect(approvals.map(({ round, decision }) => `${round} ${decision}`).sort()).toEqual(['1 refused', '2 approved'])
  const verified = await withCompany(deps.db, company, (tx) => deps.audit.verifyLog(tx))
  expect(verified).toEqual({ ok: true })
})

test('a submission that was not kept is not moved', async () => {
  const id = await reportIn('draft')
  await expect(move(id, 'submit', owner(), { totals })).rejects.toThrow('The submission of the report was not found')
  expect(await superDb.select().from(reportSubmission).where(eq(reportSubmission.reportId, id))).toEqual([])
})

test('two moves at once: one wins, 40 times', async () => {
  for (let round = 0; round < 40; round++) {
    const id = await reportIn('submitted')
    const rivals: [ReportAction, Actor, Partial<Move>] = [
      ['approve', approver(), {}],
      ['refuse', approver(), { reason: 'No.' }],
    ][round % 2] as [ReportAction, Actor, Partial<Move>]
    // Half of them without a version: the state alone decides then.
    const version = round % 4 < 2 ? { version: 1 } : {}
    const results = await Promise.allSettled([
      move(id, 'withdraw', owner(), version),
      move(id, rivals[0], rivals[1], { ...rivals[2], ...version }),
    ])
    expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected'])
    const lost = results.find((result) => result.status === 'rejected')
    // Withdrawn, the report is a draft again, of which the approver is told nothing.
    const tooLate = { statusCode: 409, code: 'version' in version ? 'CHANGED_MEANWHILE' : 'ALREADY_DECIDED' }
    const withdrawn = results[0]?.status === 'fulfilled'
    expect(lost?.reason).toMatchObject(withdrawn ? { statusCode: 404, code: 'NOT_FOUND' } : tooLate)
    const steps = await superDb.select().from(reportStep).where(eq(reportStep.reportId, id))
    // It was created, submitted, and moved once.
    expect(steps).toHaveLength(3)
    const [row] = await superDb.select().from(report).where(eq(report.id, id))
    expect(row?.version).toBe(2)
  }
}, 60_000)

describe('a right that is taken away while the move waits for the activity log', () => {
  /** Waits until a query on this database waits for the log of a company. */
  async function someoneWaitsForTheLog(): Promise<void> {
    await vi.waitFor(
      async () => {
        const { rows } = await superDb.$client.query(
          `select from pg_stat_activity where datname = current_database() and wait_event = 'advisory'`,
        )
        expect(rows).toHaveLength(1)
      },
      { timeout: 5_000, interval: 10 },
    )
  }

  /** Makes a change and its event, and commits them once `attempt` waits for that event. */
  async function overtake(change: (tx: Tx) => Promise<unknown>, attempt: () => Promise<unknown>) {
    let outcome: Promise<PromiseSettledResult<unknown>[]> | undefined
    await superDb.transaction(async (tx) => {
      await change(tx)
      await deps.audit.recordEvent(tx, { companyId: company, actorId: adam, action: 'member.changed' })
      outcome = Promise.allSettled([attempt()])
      await someoneWaitsForTheLog()
    })
    const [result] = (await outcome) ?? []
    return result
  }

  const removal = (userId: string) => (tx: Tx) =>
    tx
      .update(membership)
      .set({ removedAt: new Date() })
      .where(and(eq(membership.companyId, company), eq(membership.userId, userId)))

  test.each([
    { state: 'draft', action: 'submit' },
    { state: 'submitted', action: 'withdraw' },
    { state: 'submitted', action: 'approve' },
    { state: 'submitted', action: 'refuse' },
    { state: 'approved', action: 'return' },
    { state: 'reviewed', action: 'export' },
    { state: 'exported', action: 'reimburse' },
  ] as const)('$action by someone who is removed', async ({ state, action }) => {
    const id = await reportIn(state)
    if (state === 'draft') await prepare(id)
    const before = await written()
    const by = ACTORS[action]()
    const result = await overtake(removal(by.userId), () => move(id, action, by, { reason: 'A reason.', totals }))
    expect(result).toMatchObject({ status: 'rejected', reason: { statusCode: 404, code: 'NOT_FOUND' } })
    const after = await written()
    expect(after.events.map((event) => event.action)).toEqual(['member.changed'])
    expect({ ...after, events: [] }).toEqual({ ...before, events: [] })
  })

  test('an approval by someone who is no longer the manager', async () => {
    const id = await reportIn('submitted')
    const newManager = (tx: Tx) =>
      tx
        .update(personSettings)
        .set({ managerId: nina })
        .where(and(eq(personSettings.companyId, company), eq(personSettings.userId, olga)))
    const result = await overtake(newManager, () => move(id, 'approve', approver()))
    expect(result).toMatchObject({ status: 'rejected', reason: { code: 'NOT_FOUND' } })
    expect((await outcome()).row).toMatchObject({ state: 'submitted', version: 1 })
  })

  test('a change that takes nothing from the person lets the move go on', async () => {
    const id = await reportIn('submitted')
    const result = await overtake(removal(eli), () => move(id, 'approve', approver()))
    expect(result).toMatchObject({ status: 'fulfilled', value: { state: 'approved' } })
  })
})
