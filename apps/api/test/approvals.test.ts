import { randomUUID } from 'node:crypto'
import type { Role } from '@reimbear/core'
import { and, eq, ne } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { membership } from '../src/db/auth-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import {
  accountingSettings,
  approval,
  expense,
  notice,
  personSettings,
  report,
  reportStep,
  ruleFinding,
} from '../src/db/expense-schema.ts'
import { auditEvent } from '../src/db/schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import { moveReport } from '../src/reports/engine.ts'
import { type ExpenseInput, seedApproval, seedManager, seedReport, seedSubmission } from './support/expenses.ts'
import { seedCompany, seedMember, seedPerson, seedSession } from './support/identity.ts'
import { untilWaiting } from './support/locks.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { startTestServer } from './support/server.ts'

type Person = { id: string; name: string; cookie: string; company: string }
type Listed = { id: string; version: number } & Record<string, unknown>
type Outcome = { status: number; body: Record<string, unknown> }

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

/** Every test has a company of its own. Olga makes the reports, Marc is her manager, and Nina manages nobody. */
let company: string
let olga: Person
let marc: Person
let nina: Person

beforeEach(async () => {
  company = (await seedCompany(superDb)).id
  olga = await join('Olga', ['employee'])
  marc = await join('Marc', ['manager'])
  nina = await join('Nina', ['manager'])
  await seedManager(superDb, company, olga.id, marc.id)
})

async function join(name: string, roles: Role[], to = company): Promise<Person> {
  const { id } = await seedPerson(superDb, { email: `${randomUUID()}@acme.test`, name })
  await seedMember(superDb, to, id, roles)
  const { cookie } = await seedSession(superDb, id, 'password+totp')
  return { id, name, cookie, company: to }
}

const setRoles = (person: Person, roles: Role[], db: Pick<Db, 'update'> = superDb) =>
  db
    .update(membership)
    .set({ roles })
    .where(and(eq(membership.companyId, person.company), eq(membership.userId, person.id)))

const chooseSecond = (person: Person | null, secondApprovalAbove = 0) =>
  superDb
    .insert(accountingSettings)
    .values({ companyId: company, secondApproverId: person?.id ?? null, secondApprovalAbove })

/** Gives a person who is away today a substitute. */
const goAway = (person: Person, substitute: Person) => {
  const year = new Date().getFullYear()
  const away = {
    substituteId: substitute.id,
    substituteFrom: `${year - 1}-01-01`,
    substituteUntil: `${year + 1}-12-31`,
  }
  return superDb
    .insert(personSettings)
    .values({ companyId: company, userId: person.id, ...away })
    .onConflictDoUpdate({ target: [personSettings.companyId, personSettings.userId], set: away })
}

/** A report that waits for its first approval, or for its second one after `firstBy` gave the first. */
async function submitted(
  owner: Person = olga,
  options: { expenses?: readonly ExpenseInput[]; firstBy?: Person; single?: { title: string } } = {},
): Promise<{ id: string; number: number; expenseIds: string[] }> {
  const { expenses = [{}], firstBy, single } = options
  const seeded = await seedReport(superDb, owner.company, owner.id, {
    state: 'submitted',
    expenses,
    needsSecond: firstBy !== undefined,
    ...(single && { single }),
  })
  if (firstBy) {
    await seedApproval(superDb, { companyId: owner.company, reportId: seeded.id, level: 1, actorId: firstBy.id })
    await superDb.update(report).set({ level: 2 }).where(eq(report.id, seeded.id))
  }
  return seeded
}

/** What a rule or a check found about an expense when it was submitted. */
const find = (expenseId: string, kind: (typeof ruleFinding.$inferInsert)['kind'], round = 1) =>
  superDb.insert(ruleFinding).values({ companyId: company, expenseId, round, kind, level: 'warn' })

async function send(person: Person, method: string, path: string, body?: object): Promise<Outcome> {
  const answer = await server.call(method, `/api/approvals${path}`, {
    cookie: person.cookie,
    company: person.company,
    body,
  })
  return { status: answer.statusCode, body: answer.json() }
}

async function queueOf(person: Person, query = ''): Promise<{ reports: Listed[]; next: string | null }> {
  const { status, body } = await send(person, 'GET', query)
  expect(status).toBe(200)
  return body as Awaited<ReturnType<typeof queueOf>>
}

const idsIn = async (person: Person) => (await queueOf(person)).reports.map(({ id }) => id).sort()

type Decision = 'approve' | 'refuse' | 'ask-correction'
const decide = (person: Person, id: string, action: Decision = 'approve', body: object = {}) =>
  send(person, 'POST', `/${id}/${action}`, { version: 1, ...body })

/** Approves reports together, and returns the code of each. */
async function approveAll(person: Person, ...reports: (string | { id: string; version: number })[]) {
  const sent = reports.map((each) => (typeof each === 'string' ? { id: each, version: 1 } : each))
  const { status, body } = await send(person, 'POST', '/approve', { reports: sent })
  expect(status).toBe(200)
  const results = body.results as { id: string; code: string | null }[]
  expect(results.map(({ id }) => id)).toEqual(sent.map(({ id }) => id))
  return results.map(({ code }) => code)
}

const rowOf = async (id: string, of = company) =>
  (
    await superDb
      .select()
      .from(report)
      .where(and(eq(report.companyId, of), eq(report.id, id)))
  )[0]
const approvalsOf = (id: string) =>
  superDb.select().from(approval).where(eq(approval.reportId, id)).orderBy(approval.round, approval.level)

/** Everything that a decision can write about the company. */
async function written() {
  return {
    reports: await superDb.select().from(report).where(eq(report.companyId, company)).orderBy(report.id),
    steps: await superDb.select().from(reportStep).where(eq(reportStep.companyId, company)).orderBy(reportStep.id),
    approvals: await superDb.select().from(approval).where(eq(approval.companyId, company)).orderBy(approval.id),
    notices: await superDb.select().from(notice).where(eq(notice.companyId, company)).orderBy(notice.id),
    events: await superDb.select().from(auditEvent).where(eq(auditEvent.companyId, company)).orderBy(auditEvent.seq),
  }
}

const refused = (status: number, code: string) => ({ status, body: { code } })
const ALREADY_DECIDED = refused(409, 'ALREADY_DECIDED')
const CHANGED = refused(409, 'CHANGED_MEANWHILE')
const NOT_FOUND = refused(404, 'NOT_FOUND')
const FORBIDDEN = refused(403, 'FORBIDDEN')

describe('what waits for a person', () => {
  test('says what was paid in each currency', async () => {
    const yen = { country: 'JP', currency: 'JPY', currencyDigits: 0, rate: '0.0054', rateSource: 'ecb' } as const
    const { id } = await submitted(olga, {
      expenses: [{ amount: 4650 }, { ...yen, amount: 12_000 }, { ...yen, amount: 3_000 }],
    })
    const { reports } = await queueOf(marc)
    expect(reports.find((each) => each.id === id)?.totals).toEqual([
      { currency: 'CHF', amount: 4650 },
      { currency: 'JPY', amount: 15_000 },
    ])
  })

  test('is listed with its owner, its total and what was found', async () => {
    const { id, number, expenseIds } = await submitted(olga, { expenses: [{ amount: 4650 }, {}, { amount: 100 }] })
    const [first = '', second = ''] = expenseIds
    await find(first, 'limit')
    await find(second, 'limit')
    await find(second, 'duplicate')
    const calm = await submitted()
    const { reports, next } = await queueOf(marc)
    expect(next).toBeNull()
    expect(reports).toHaveLength(2)
    expect(reports.find((each) => each.id === id)).toEqual({
      id,
      number,
      title: `Report ${number}`,
      single: false,
      version: 1,
      owner: { userId: olga.id, name: 'Olga' },
      submittedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
      total: 9400,
      currency: 'CHF',
      totals: [{ currency: 'CHF', amount: 9400 }],
      count: 3,
      findings: [
        { kind: 'duplicate', level: 'warn', count: 1 },
        { kind: 'limit', level: 'warn', count: 2 },
      ],
      flagged: true,
      notChecked: false,
      actingFor: null,
      level: 1,
    })
    expect(reports.find((each) => each.id === calm.id)).toMatchObject({ count: 1, findings: [], flagged: false })
  })

  test('is only what that person can decide now', async () => {
    const { id } = await submitted()
    const own = await submitted(marc)
    for (const state of ['draft', 'approved', 'reviewed'] as const) {
      await seedReport(superDb, company, olga.id, { state, expenses: [{}] })
    }
    expect(await idsIn(marc)).toEqual([id])
    // Marc has no manager, so everyone who can approve is asked, and he is not.
    expect(await idsIn(nina)).toEqual([own.id])
    expect(await send(olga, 'GET', '')).toEqual(FORBIDDEN)

    await decide(marc, id)
    expect(await idsIn(marc)).toEqual([])
  })

  test('is also that of an absent person, who is named and can still decide', async () => {
    const { id } = await submitted()
    await goAway(marc, nina)
    expect((await queueOf(nina)).reports).toMatchObject([{ id, actingFor: { userId: marc.id, name: 'Marc' } }])
    expect((await queueOf(marc)).reports).toMatchObject([{ id, actingFor: null }])
  })

  test('goes from the first approver to the second', async () => {
    await chooseSecond(nina)
    const { id } = await submitted(olga, { firstBy: marc })
    expect(await idsIn(marc)).toEqual([])
    expect((await queueOf(nina)).reports).toMatchObject([{ id, level: 2 }])
  })

  test('no longer has the findings of a round that is over', async () => {
    const { id, expenseIds } = await submitted()
    await find(expenseIds[0] ?? '', 'limit')
    expect(await approveAll(marc, id)).toEqual(['OPEN_IT_FIRST'])
    await decide(marc, id, 'ask-correction', { reason: 'Too much.' })
    const version = await submitAgain(id)
    expect((await queueOf(marc)).reports).toMatchObject([{ id, version, findings: [], flagged: false }])
    expect(await approveAll(marc, { id, version })).toEqual([null])
  })

  test('comes in pages, from the latest, even when several were sent at the same moment', async () => {
    const at = new Date('2026-12-01T10:00:00.123Z')
    const ids: string[] = []
    for (let index = 0; index < 5; index++) ids.push((await submitted()).id)
    await submitted(marc)
    // The microseconds would be lost in a `Date`, and a page would then start too late.
    await superDb.$client.query(
      `update app.report set submitted_at = $2::timestamptz + interval '7 microseconds' where id = any ($1)`,
      [ids.slice(0, 4), at],
    )
    const seen: string[] = []
    let next: string | null = null
    let pages = 0
    do {
      const page = await queueOf(marc, `?limit=2${next === null ? '' : `&before=${next}`}`)
      seen.push(...page.reports.map(({ id }) => id))
      next = page.next
      pages++
    } while (next !== null && pages < 10)
    expect(pages).toBe(3)
    expect(seen).toEqual([ids[4], ...ids.slice(0, 4).sort().reverse()])
    expect(await send(marc, 'GET', '?before=nonsense')).toEqual(refused(400, 'INVALID_REQUEST'))
  })

  test('is nothing of another company, whatever the person is there', async () => {
    await submitted()
    const bravo = (await seedCompany(superDb, { name: 'Bravo' })).id
    await seedMember(superDb, bravo, marc.id, ['manager', 'admin'])
    expect(await idsIn({ ...marc, company: bravo })).toEqual([])
  })
})

/** The owner sends a report that came back to them, unchanged. Returns its new version. */
async function submitAgain(id: string): Promise<number> {
  const row = await rowOf(id)
  if (!row) throw new Error('The report was not found')
  await seedSubmission(superDb, { companyId: company, reportId: id, round: row.round, total: 4650 })
  const by = { as: 'owner', userId: row.ownerId } as const
  const sent = await withCompany(server.deps.db, company, (tx) =>
    moveReport(tx, server.deps, {
      companyId: company,
      reportId: id,
      action: 'submit',
      by,
      totals: { total: 4650, paidOut: 4650 },
    }),
  )
  return sent.version
}

describe('a decision', () => {
  test('approves, with a word if there is one', async () => {
    const { id } = await submitted()
    const answer = await decide(marc, id, 'approve', { reason: ' Fine.\nThank you. ' })
    expect(answer).toEqual({ status: 200, body: { id, state: 'approved', level: 1, version: 2 } })
    expect(await approvalsOf(id)).toMatchObject([
      { actorId: marc.id, actingForId: null, decision: 'approved', reason: 'Fine.\nThank you.' },
    ])
  })

  test.each([
    ['refuse', 'refused'],
    ['ask-correction', 'correction'],
  ] as const)('to %s gives the report back, with a reason', async (action, decision) => {
    const { id } = await submitted()
    const before = await written()
    for (const body of [{}, { reason: '' }, { reason: ' \n ' }]) {
      expect(await decide(marc, id, action, body)).toEqual(refused(422, 'REASON_REQUIRED'))
    }
    for (const reason of ['Not \u202Ethis', 'Bell \u0007', 'x'.repeat(1001)]) {
      expect(await decide(marc, id, action, { reason })).toEqual(refused(400, 'INVALID_REQUEST'))
    }
    expect(await written()).toEqual(before)

    const answer = await decide(marc, id, action, { reason: 'The hotel is missing.' })
    expect(answer).toEqual({ status: 200, body: { id, state: 'draft', level: 1, version: 2 } })
    expect(await rowOf(id)).toMatchObject({ state: 'draft', round: 2 })
    expect(await approvalsOf(id)).toMatchObject([{ decision, reason: 'The hotel is missing.' }])
  })

  test('by a substitute is written as theirs, for the absent person', async () => {
    const [one, two] = [await submitted(), await submitted()]
    await goAway(marc, nina)
    expect(await decide(nina, one.id)).toMatchObject({ status: 200 })
    expect(await approveAll(nina, two.id)).toEqual([null])
    for (const { id } of [one, two]) {
      expect(await approvalsOf(id)).toMatchObject([{ actorId: nina.id, actingForId: marc.id }])
    }
  })

  test('on a report that is unknown, or of another company, finds nothing', async () => {
    const { id } = await submitted()
    const bravo = (await seedCompany(superDb, { name: 'Bravo' })).id
    const gil = await join('Gil', ['manager'], bravo)
    const before = await written()
    for (const reportId of [id, randomUUID()]) {
      expect(await decide(gil, reportId)).toEqual(NOT_FOUND)
      expect(await approveAll(gil, reportId)).toEqual(['NOT_YOURS_TO_APPROVE'])
    }
    expect(await written()).toEqual(before)

    // The same id may exist in both companies.
    const paul = await join('Paul', ['employee'], bravo)
    const other = { id, companyId: bravo, ownerId: paul.id, number: 1, title: 'B', currency: 'CHF' }
    await superDb.insert(report).values(other)
    await seedSubmission(superDb, { companyId: bravo, reportId: id, round: 1, total: 0 })
    await superDb
      .update(report)
      .set({ state: 'submitted', total: 0, submittedAt: new Date() })
      .where(and(eq(report.companyId, bravo), eq(report.id, id)))
    expect((await queueOf(gil)).reports).toMatchObject([{ id, title: 'B', count: 0 }])
    expect(await decide(gil, id)).toMatchObject({ status: 200 })
    expect(await rowOf(id, bravo)).toMatchObject({ state: 'approved' })
    expect(await written()).toEqual(before)
  })

  test('on another version than the one that was read is refused', async () => {
    const { id } = await submitted()
    await withCompany(server.deps.db, company, (tx) =>
      moveReport(tx, server.deps, {
        companyId: company,
        reportId: id,
        action: 'withdraw',
        by: { as: 'owner', userId: olga.id },
      }),
    )
    // It is a draft now, which is nobody else's.
    expect(await decide(marc, id)).toEqual(NOT_FOUND)
    const version = await submitAgain(id)
    const before = await written()
    for (const action of ['approve', 'refuse', 'ask-correction'] as const) {
      expect(await decide(marc, id, action, { reason: 'A reason.' })).toEqual(CHANGED)
    }
    expect(await approveAll(marc, id)).toEqual(['CHANGED_MEANWHILE'])
    expect(await written()).toEqual(before)
    expect(await decide(marc, id, 'approve', { version })).toMatchObject({ status: 200 })
  })
})

describe('nobody approves their own expenses', () => {
  const CASES: Record<string, () => Promise<{ owner: Person; id: string }>> = {
    'as a manager': async () => {
      await seedManager(superDb, company, marc.id, nina.id)
      return { owner: marc, id: (await submitted(marc)).id }
    },
    'as the substitute of their manager': async () => {
      await seedManager(superDb, company, marc.id, nina.id)
      await goAway(nina, marc)
      return { owner: marc, id: (await submitted(marc)).id }
    },
    'through their own substitute': async () => {
      await setRoles(olga, ['manager'])
      await goAway(olga, marc)
      return { owner: olga, id: (await submitted()).id }
    },
    'as the second approver': async () => {
      await chooseSecond(marc)
      return { owner: marc, id: (await submitted(marc, { firstBy: nina })).id }
    },
    'as the only approver': async () => {
      const { id } = await submitted(nina)
      await superDb
        .update(membership)
        .set({ roles: ['employee'] })
        .where(and(eq(membership.companyId, company), ne(membership.userId, nina.id)))
      return { owner: nina, id }
    },
    'as an administrator with every role': async () => {
      const ada = await join('Ada', ['employee', 'manager', 'accountant', 'admin'])
      return { owner: ada, id: (await submitted(ada)).id }
    },
  }

  test.each(Object.keys(CASES))('%s', async (name) => {
    const made = await CASES[name]?.()
    if (!made) throw new Error('The case was not found')
    const { owner, id } = made
    const before = await written()
    expect(await idsIn(owner)).toEqual([])
    for (const action of ['approve', 'refuse', 'ask-correction'] as const) {
      expect(await decide(owner, id, action, { reason: 'It is mine.' })).toEqual(NOT_FOUND)
    }
    expect(await approveAll(owner, id)).toEqual(['NOT_YOURS_TO_APPROVE'])
    expect(await written()).toEqual(before)
  })

  test('in bulk, among those of others', async () => {
    const own = await submitted(marc)
    const [one, two] = [await submitted(), await submitted()]
    expect(await approveAll(marc, one.id, own.id, two.id)).toEqual([null, 'NOT_YOURS_TO_APPROVE', null])
    expect(await rowOf(own.id)).toMatchObject({ state: 'submitted' })
  })
})

describe('a second person', () => {
  /** A report of CHF 46.50 that its owner sends now. */
  async function sendNow(): Promise<string> {
    const { id } = await seedReport(superDb, company, olga.id, { state: 'draft', expenses: [{ amount: 4650 }] })
    await superDb.update(expense).set({ lockedAt: new Date() }).where(eq(expense.reportId, id))
    await submitAgain(id)
    return id
  }

  test('is needed above the amount, not at it', async () => {
    await chooseSecond(nina, 4650)
    const at = await sendNow()
    expect((await decide(marc, at, 'approve', { version: 2 })).body).toMatchObject({ state: 'approved', level: 1 })

    await superDb
      .update(accountingSettings)
      .set({ secondApprovalAbove: 4649 })
      .where(eq(accountingSettings.companyId, company))
    const above = await sendNow()
    expect((await decide(marc, above, 'approve', { version: 2 })).body).toMatchObject({ state: 'submitted', level: 2 })
    expect((await decide(nina, above, 'approve', { version: 3 })).body).toMatchObject({ state: 'approved', level: 2 })
    expect(await approvalsOf(above)).toMatchObject([
      { level: 1, actorId: marc.id },
      { level: 2, actorId: nina.id },
    ])
  })

  test('is someone else, even when the first is also the one who was chosen', async () => {
    await chooseSecond(marc)
    const { id } = await submitted(olga, { firstBy: marc })
    const before = await written()
    expect(await decide(marc, id)).toEqual(ALREADY_DECIDED)
    expect(await approveAll(marc, id)).toEqual(['ALREADY_DECIDED'])
    expect(await written()).toEqual(before)
    expect(await decide(nina, id)).toMatchObject({ status: 200 })
  })
})

describe('a manager who loses the role', () => {
  test('between the list and the click', async () => {
    const { id } = await submitted()
    expect(await idsIn(marc)).toEqual([id])
    await setRoles(marc, ['employee'])
    expect(await decide(marc, id)).toEqual(FORBIDDEN)
    expect(await send(marc, 'POST', '/approve', { reports: [{ id, version: 1 }] })).toEqual(FORBIDDEN)
    expect(await rowOf(id)).toMatchObject({ state: 'submitted', version: 1 })
  })

  test('while the request waits', async () => {
    const { id } = await submitted()
    /** Takes the role away while `attempt`, which the guard let through, waits for the report. */
    const overtake = async <T>(attempt: () => Promise<T>): Promise<T> => {
      let answer: Promise<T> | undefined
      await superDb.transaction(async (tx) => {
        await tx.select().from(report).where(eq(report.id, id)).for('update')
        await setRoles(marc, ['employee'], tx)
        answer = attempt()
        await untilWaiting(superDb, 1)
      })
      if (!answer) throw new Error('Nothing was attempted')
      return answer
    }
    const before = await written()
    expect(await overtake(() => decide(marc, id))).toEqual(FORBIDDEN)
    await setRoles(marc, ['manager'])
    expect(await overtake(() => approveAll(marc, id))).toEqual(['NOT_YOURS_TO_APPROVE'])
    expect(await written()).toEqual(before)
  })
})

describe('several at once', () => {
  test('ten, of which one is flagged and one was already decided', async () => {
    const reports: Awaited<ReturnType<typeof submitted>>[] = []
    for (let index = 0; index < 10; index++) reports.push(await submitted())
    const [flagged, decided] = [reports[3], reports[6]]
    await find(flagged?.expenseIds[0] ?? '', 'rate-not-verified')
    await decide(marc, decided?.id ?? '')

    const codes = await approveAll(marc, ...reports.map(({ id }) => id))
    const expected = Array<string | null>(10).fill(null).with(3, 'OPEN_IT_FIRST').with(6, 'ALREADY_DECIDED')
    expect(codes).toEqual(expected)
    for (const { id } of reports) {
      expect(await approvalsOf(id)).toHaveLength(id === flagged?.id ? 0 : 1)
      expect(await rowOf(id)).toMatchObject({ state: id === flagged?.id ? 'submitted' : 'approved' })
    }
    // Once it is open, it is approved like any other.
    expect(await decide(marc, flagged?.id ?? '')).toMatchObject({ status: 200 })
  })

  test('at least one and at most 50', async () => {
    const reports = Array.from({ length: 51 }, () => ({ id: randomUUID(), version: 1 }))
    expect(await send(marc, 'POST', '/approve', { reports })).toEqual(refused(400, 'INVALID_REQUEST'))
    expect(await send(marc, 'POST', '/approve', { reports: [] })).toEqual(refused(400, 'INVALID_REQUEST'))
  })
})

describe('an expense that was sent on its own', () => {
  const lunch = () => submitted(olga, { single: { title: 'Café du Port' } })
  const trip = () =>
    submitted(olga, {
      expenses: [{ kind: 'mileage', merchant: null, tripMetres: 62_000 }],
      single: { title: 'Geneva – Lausanne' },
    })
  const toldAbout = (reportId: string) =>
    superDb
      .select({ kind: notice.kind, userId: notice.userId, data: notice.data })
      .from(notice)
      .where(eq(notice.reportId, reportId))

  test('is listed among the reports, under its merchant or its trip', async () => {
    const ids = { lunch: (await lunch()).id, trip: (await trip()).id, report: (await submitted()).id }
    const { reports } = await queueOf(marc)
    expect(reports).toHaveLength(3)
    const listed = (id: string) => reports.find((each) => each.id === id)
    expect(listed(ids.lunch)).toMatchObject({ single: true, title: 'Café du Port', count: 1, flagged: false })
    expect(listed(ids.trip)).toMatchObject({ single: true, title: 'Geneva – Lausanne', count: 1, flagged: false })
    expect(listed(ids.report)).toMatchObject({ single: false })
  })

  test('is approved with reports, unless something was found about it', async () => {
    const [calm, flagged, ordinary] = [await lunch(), await trip(), await submitted()]
    await find(flagged.expenseIds[0] ?? '', 'mileage-limit')
    expect(await approveAll(marc, calm.id, flagged.id, ordinary.id)).toEqual([null, 'OPEN_IT_FIRST', null])
    expect(await rowOf(calm.id)).toMatchObject({ state: 'approved', single: true })
    expect(await rowOf(flagged.id)).toMatchObject({ state: 'submitted' })
    expect((await queueOf(marc)).reports).toMatchObject([{ id: flagged.id, single: true, flagged: true }])
    expect(await decide(marc, flagged.id)).toMatchObject({ status: 200 })
  })

  test('is told apart from a report in every notice of its way', async () => {
    await chooseSecond(nina)
    const alan = await join('Alan', ['accountant'])
    for (const single of [true, false]) {
      const made = { expenses: [{}], needsSecond: true, ...(single && { single: { title: 'Café du Port' } }) }
      const { id } = await seedReport(superDb, company, olga.id, { state: 'submitted', ...made })
      const data = expect.objectContaining({ single: String(single) })
      await decide(marc, id)
      expect(await toldAbout(id)).toEqual([{ kind: 'report-submitted', userId: nina.id, data }])
      await decide(nina, id, 'approve', { version: 2 })
      const told = await toldAbout(id)
      expect(told).toHaveLength(3)
      expect(told).toContainEqual({ kind: 'report-approved', userId: olga.id, data })
      expect(told).toContainEqual({ kind: 'report-to-review', userId: alan.id, data })

      const { id: back } = await seedReport(superDb, company, olga.id, { state: 'submitted', ...made })
      await decide(marc, back, 'ask-correction', { reason: 'Which client?' })
      expect(await toldAbout(back)).toEqual([{ kind: 'report-returned', userId: olga.id, data }])
    }
  })
})

describe('two decisions on the same approval', () => {
  /** Two people who can both approve: whoever has no manager is approved by anyone who can. */
  const withoutManager = async () => (await submitted(await join('Eli', ['employee']))).id

  test('at the same moment make one, 10 times', async () => {
    for (let time = 0; time < 10; time++) {
      const id = await withoutManager()
      const answers = await Promise.all([decide(marc, id), decide(nina, id)])
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
      expect(answers).toContainEqual(ALREADY_DECIDED)
      expect(await approvalsOf(id)).toHaveLength(1)
    }
  })

  test('in opposite directions: the second is told', async () => {
    const id = await withoutManager()
    expect(await decide(marc, id, 'refuse', { reason: 'Not ours.' })).toMatchObject({ status: 200 })
    expect(await decide(nina, id)).toEqual(ALREADY_DECIDED)
    expect(await approveAll(nina, id)).toEqual(['ALREADY_DECIDED'])
    expect(await rowOf(id)).toMatchObject({ state: 'draft', version: 2 })
  })

  test('by the same person, whose first answer was lost', async () => {
    await chooseSecond(nina)
    const once = await submitted()
    const twice = await seedReport(superDb, company, olga.id, { state: 'submitted', expenses: [{}], needsSecond: true })
    for (const { id } of [once, twice]) {
      expect(await decide(marc, id)).toMatchObject({ status: 200 })
      const before = await written()
      expect(await decide(marc, id)).toEqual(ALREADY_DECIDED)
      expect(await approveAll(marc, id)).toEqual(['ALREADY_DECIDED'])
      expect(await written()).toEqual(before)
    }
  })

  test('by the first of two approvers, however the second click comes', async () => {
    await chooseSecond(nina)
    const { id } = await seedReport(superDb, company, olga.id, {
      state: 'submitted',
      expenses: [{}],
      needsSecond: true,
    })
    const clicks = await Promise.all([decide(marc, id), decide(marc, id)])
    expect(clicks.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(clicks).toContainEqual(ALREADY_DECIDED)
    const before = await written()
    // A second tab has read the report again since, or has another manager in the meantime.
    const later = async () => {
      expect(await decide(marc, id, 'approve', { version: 2 })).toEqual(ALREADY_DECIDED)
      expect(await decide(marc, id, 'refuse', { version: 2, reason: 'No.' })).toEqual(ALREADY_DECIDED)
      expect(await approveAll(marc, { id, version: 2 })).toEqual(['ALREADY_DECIDED'])
    }
    await later()
    await seedManager(superDb, company, olga.id, nina.id)
    await later()
    expect(await written()).toEqual(before)
  })

  test('tell nothing to whoever was never asked', async () => {
    const { id } = await submitted()
    await decide(marc, id)
    for (const version of [1, 2]) expect(await decide(nina, id, 'approve', { version })).toEqual(NOT_FOUND)
    expect(await approveAll(nina, id)).toEqual(['NOT_YOURS_TO_APPROVE'])
  })
})
