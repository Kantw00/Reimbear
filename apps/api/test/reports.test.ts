import { randomUUID } from 'node:crypto'
import { and, eq, isNull } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { createDb, type Db } from '../src/db/client.ts'
import { nextNumber } from '../src/db/counters.ts'
import { expense, expenseLine, notice, report, reportComment, reportStep } from '../src/db/expense-schema.ts'
import { lockReports } from '../src/db/locks.ts'
import { auditEvent } from '../src/db/schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import { moveReport } from '../src/reports/engine.ts'
import { seedExpense, seedReport } from './support/expenses.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { answerOf, type Colleague, type ReportCompany, refused, reportCompany } from './support/report-company.ts'
import { actionsOf } from './support/rows.ts'
import { startTestServer } from './support/server.ts'

let database: TestDatabase
let superDb: Db
let server: Awaited<ReturnType<typeof startTestServer>>
/** Every test has a company of its own. */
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

/** Olga makes a report of these expenses. */
async function draftOf(expenseIds: string[] = [], title = 'Lyon supplier visit'): Promise<string> {
  const id = randomUUID()
  expect((await olga.call('POST', '/reports', { id, title, expenseIds })).statusCode).toBe(201)
  return id
}
const read = async (id: string, who = olga) => (await answerOf(who.call('GET', `/reports/${id}`))).body
const rowOf = async (id: string) => (await superDb.select().from(report).where(eq(report.id, id)))[0]
const expenseRow = async (id: string) => (await superDb.select().from(expense).where(eq(expense.id, id)))[0]
const submit = (id: string, version = 1) => olga.call('POST', `/reports/${id}/submit`, { version, explanations: [] })
const sendAlone = (id: string, version = 1) =>
  olga.call('POST', '/expenses/submit', { expenses: [{ id, version }], explanations: [] })
const decide = (id: string, action: 'approve' | 'refuse', who = acme.marc) =>
  withCompany(server.deps.db, acme.id, (tx) =>
    moveReport(tx, server.deps, {
      companyId: acme.id,
      reportId: id,
      action,
      by: { as: 'approver', userId: who.id, actingFor: null },
      ...(action === 'refuse' ? { reason: 'Which client?' } : {}),
    }),
  )

describe('a new report', () => {
  test('holds the expenses that were chosen, with the next number of the company', async () => {
    const [lunch, train] = [await acme.expense(), await acme.expense()]
    const id = randomUUID()
    const body = { id, title: ' Lyon supplier visit ', expenseIds: [lunch, train] }
    expect(await answerOf(olga.call('POST', '/reports', body))).toEqual({
      status: 201,
      body: { id, number: 1, version: 1 },
    })
    expect(await rowOf(id)).toMatchObject({
      ownerId: olga.id,
      title: 'Lyon supplier visit',
      state: 'draft',
      currency: 'CHF',
      single: false,
    })
    expect(await expenseRow(lunch)).toMatchObject({ reportId: id, version: 2 })
    expect(await expenseRow(train)).toMatchObject({ reportId: id, version: 2 })
    const steps = await superDb.select().from(reportStep).where(eq(reportStep.reportId, id))
    expect(steps).toMatchObject([{ action: 'create', fromState: null, toState: 'draft', actorId: olga.id, round: 1 }])
    const next = await answerOf(olga.call('POST', '/reports', { id: randomUUID(), title: 'Next', expenseIds: [] }))
    expect(next.body.number).toBe(2)
  })

  test('is made once, however often it is sent', async () => {
    const lunch = await acme.expense()
    const body = { id: randomUUID(), title: 'Lyon', expenseIds: [lunch] }
    const answers = await Promise.all(Array.from({ length: 5 }, () => answerOf(olga.call('POST', '/reports', body))))
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 200, 200, 200, 201])
    for (const { body: answered } of answers) expect(answered).toEqual({ id: body.id, number: 1, version: 1 })
    expect(await superDb.$count(report, eq(report.companyId, acme.id))).toBe(1)
    expect(await answerOf(acme.eli.call('POST', '/reports', { ...body, expenseIds: [] }))).toEqual(
      refused(409, 'ID_ALREADY_USED'),
    )
  })

  test('takes no expense of someone else, taken away, taken back, or that is nowhere', async () => {
    const ofEli = await seedExpense(superDb, acme.id, acme.eli.id)
    const takenAway = await acme.expense({ lockedAt: new Date(), withdrawnAt: new Date() })
    for (const expenseId of [ofEli, takenAway, randomUUID()]) {
      const body = { id: randomUUID(), title: 'Lyon', expenseIds: [await acme.expense(), expenseId] }
      expect(await answerOf(olga.call('POST', '/reports', body))).toEqual(refused(422, 'UNKNOWN_EXPENSE'))
    }
    expect(await superDb.$count(report, eq(report.companyId, acme.id))).toBe(0)
    // Nothing of a refused report stays, its number included.
    expect((await rowOf(await draftOf()))?.number).toBe(1)
  })

  test('takes no expense of another report', async () => {
    const lunch = await acme.expense()
    await draftOf([lunch])
    const body = { id: randomUUID(), title: 'Lyon', expenseIds: [lunch] }
    expect(await answerOf(olga.call('POST', '/reports', body))).toEqual(refused(409, 'EXPENSE_IN_REPORT'))
  })

  test('needs a name on one line, and holds at most 500 expenses', async () => {
    for (const title of ['', ' ', 'Two\nlines', 'See https://evil.test', 'x'.repeat(201)]) {
      const body = { id: randomUUID(), title, expenseIds: [] }
      expect(await answerOf(olga.call('POST', '/reports', body)), title).toEqual(refused(400, 'INVALID_REQUEST'))
    }
    const expenseIds = Array.from({ length: 501 }, () => randomUUID())
    const full = { id: randomUUID(), title: 'Lyon', expenseIds }
    expect(await answerOf(olga.call('POST', '/reports', full))).toEqual(refused(422, 'REPORT_FULL'))
  })

  test('adding one expense to two reports at once: one gets it', async () => {
    for (let round = 0; round < 10; round++) {
      const lunch = await acme.expense()
      const [first, second] = [await draftOf(), await draftOf()]
      const add = (id: string) => answerOf(olga.call('PATCH', `/reports/${id}`, { version: 1, add: [lunch] }))
      const answers = await Promise.all([add(first), add(second)])
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
      expect(answers).toContainEqual(refused(409, 'EXPENSE_IN_REPORT'))
      expect((await expenseRow(lunch))?.reportId).toBe(answers[0]?.status === 200 ? first : second)
    }
  })
})

describe('a draft', () => {
  test('is renamed, and expenses join and leave it', async () => {
    const [lunch, train] = [await acme.expense(), await acme.expense()]
    const id = await draftOf([lunch])
    const change = { version: 1, title: 'Lyon in December', add: [train], remove: [lunch] }
    expect(await answerOf(olga.call('PATCH', `/reports/${id}`, change))).toEqual({ status: 200, body: { version: 2 } })
    expect(await rowOf(id)).toMatchObject({ title: 'Lyon in December', version: 2 })
    expect(await expenseRow(lunch)).toMatchObject({ reportId: null, version: 3 })
    expect(await expenseRow(train)).toMatchObject({ reportId: id, version: 2 })
    // One that is in it already stays as it is.
    expect((await olga.call('PATCH', `/reports/${id}`, { version: 2, add: [train] })).statusCode).toBe(200)
    expect(await expenseRow(train)).toMatchObject({ reportId: id, version: 2 })
  })

  test('refuses an old version, an unknown expense, and one that joins and leaves', async () => {
    const [lunch, train] = [await acme.expense(), await acme.expense()]
    const id = await draftOf([lunch])
    const change = (body: object) => answerOf(olga.call('PATCH', `/reports/${id}`, { version: 1, ...body }))
    expect(await change({ remove: [train] })).toEqual(refused(422, 'UNKNOWN_EXPENSE'))
    expect(await change({ add: [await seedExpense(superDb, acme.id, acme.eli.id)] })).toEqual(
      refused(422, 'UNKNOWN_EXPENSE'),
    )
    expect(await change({ add: [train], remove: [train] })).toEqual(refused(400, 'INVALID_REQUEST'))
    expect(await change({ title: ' ' })).toEqual(refused(400, 'INVALID_REQUEST'))
    expect((await change({ title: 'Lyon' })).status).toBe(200)
    expect(await change({ title: 'Paris' })).toEqual(refused(409, 'CHANGED_MEANWHILE'))
  })

  test('holds at most 500 expenses', async () => {
    const id = await draftOf()
    const row = { companyId: acme.id, ownerId: olga.id, kind: 'purchase' } as const
    await superDb.insert(expense).values(Array.from({ length: 499 }, () => ({ ...row, reportId: id })))
    const [one, two] = [await acme.expense(), await acme.expense()]
    const add = (add: string[]) => answerOf(olga.call('PATCH', `/reports/${id}`, { version: 1, add }))
    expect(await add([one, two])).toEqual(refused(422, 'REPORT_FULL'))
    expect((await add([one])).status).toBe(200)
  })

  test('is deleted, and its expenses are kept', async () => {
    const lunch = await acme.expense()
    const id = await draftOf([lunch])
    expect(await answerOf(olga.call('DELETE', `/reports/${id}`))).toEqual({ status: 204, body: null })
    expect(await rowOf(id)).toBeUndefined()
    expect(await expenseRow(lunch)).toMatchObject({ reportId: null })
    const [event] = await superDb.select().from(auditEvent).where(eq(auditEvent.companyId, acme.id))
    expect(event).toMatchObject({ action: 'report.delete', actorId: olga.id, targetId: id, data: { number: 1 } })
    expect(await answerOf(olga.call('DELETE', `/reports/${id}`))).toEqual(refused(404, 'NOT_FOUND'))
  })

  test('is not deleted once it was submitted, and hidden from the list when it is empty', async () => {
    const lunch = await acme.expense()
    const id = await draftOf([lunch])
    await submit(id)
    expect(await answerOf(olga.call('DELETE', `/reports/${id}`))).toEqual(refused(409, 'REPORT_NOT_DRAFT'))
    expect(await answerOf(olga.call('PATCH', `/reports/${id}`, { version: 2, title: 'X' }))).toEqual(
      refused(409, 'REPORT_NOT_DRAFT'),
    )
    expect((await olga.call('POST', `/reports/${id}/withdraw`, { version: 2 })).statusCode).toBe(200)
    expect(await answerOf(olga.call('DELETE', `/reports/${id}`))).toEqual(refused(409, 'REPORT_WAS_SUBMITTED'))
    const listed = async () =>
      (await answerOf(olga.call('GET', '/reports'))).body.reports.map((r: { id: string }) => r.id)
    expect(await listed()).toEqual([id])
    expect((await olga.call('PATCH', `/reports/${id}`, { version: 3, remove: [lunch] })).statusCode).toBe(200)
    expect(await listed()).toEqual([])
    // An empty one that was never submitted is a report that its owner has just made.
    expect(await listed().then(() => draftOf())).toBe((await listed())[0])
  })

  test('is of its owner alone', async () => {
    const id = await draftOf([await acme.expense()])
    for (const who of [acme.marc, acme.alan, acme.adam, acme.eli]) {
      for (const [method, path, body] of [
        ['GET', '', undefined],
        ['PATCH', '', { version: 1, title: 'Mine' }],
        ['DELETE', '', undefined],
        ['POST', '/submit', { version: 1, explanations: [] }],
        ['POST', '/withdraw', { version: 1 }],
        ['POST', '/comments', { body: 'Hello' }],
      ] as const) {
        const answer = await answerOf(who.call(method, `/reports/${id}${path}`, body))
        expect(answer, `${method} ${path}`).toEqual(refused(404, 'NOT_FOUND'))
      }
    }
    expect(await rowOf(id)).toMatchObject({ version: 1, state: 'draft' })
  })
})

describe('the reports of a person', () => {
  test('come from the newest, page by page, and of one state if asked', async () => {
    // At the same moment: the id tells them apart.
    const createdAt = new Date('2026-12-01T10:00:00Z')
    const ids = Array.from({ length: 5 }, () => randomUUID())
      .sort()
      .reverse()
    for (const [index, id] of ids.entries()) {
      const row = { id, companyId: acme.id, ownerId: olga.id, number: 100 + index, title: `Report ${index}` }
      await superDb.insert(report).values({ ...row, currency: 'CHF', createdAt })
    }
    await acme.expense({ reportId: ids[2] ?? '' })
    expect((await submit(ids[2] ?? '')).statusCode).toBe(200)
    const seen: string[] = []
    let next: string | null = null
    do {
      const page: string = next === null ? '' : `&before=${encodeURIComponent(next)}`
      const { body } = await answerOf(olga.call('GET', `/reports?limit=2${page}`))
      expect(body.reports.length).toBeLessThanOrEqual(2)
      seen.push(...body.reports.map(({ id }: { id: string }) => id))
      next = body.next
    } while (next !== null)
    expect(seen).toEqual(ids)
    const { body } = await answerOf(olga.call('GET', '/reports?state=submitted'))
    expect(body.reports).toMatchObject([
      { id: ids[2], title: 'Report 2', state: 'submitted', single: false, currency: 'CHF', total: 4650, count: 1 },
    ])
    expect((await answerOf(acme.eli.call('GET', '/reports'))).body).toMatchObject({ reports: [], next: null })
    expect(await answerOf(olga.call('GET', '/reports?before=nonsense'))).toEqual(refused(400, 'INVALID_REQUEST'))
  })

  test('add up what a draft holds so far', async () => {
    await draftOf([await acme.expense({ amount: 1000 }), await acme.expense({ amount: null, companyAmount: null })])
    const { body } = await answerOf(olga.call('GET', '/reports'))
    expect(body.reports).toMatchObject([{ total: 1000, count: 2 }])
  })

  test('owed counts approved, reviewed and exported reports, reversals included', async () => {
    const seed = (state: Parameters<typeof seedReport>[3]['state'], amount: number, ownerId = olga.id) =>
      seedReport(superDb, acme.id, ownerId, { state, expenses: [{ amount }] })
    await seed('draft', 1)
    await seed('submitted', 20)
    await seed('approved', 300)
    await seed('reviewed', 4_000)
    await seed('exported', 50_000)
    const paid = await seed('reimbursed', 600_000)
    await seed('approved', 7_000_000, acme.eli.id)
    const owed = async () => (await answerOf(olga.call('GET', '/reports?state=draft'))).body.owed
    expect(await owed()).toEqual({ amount: 54_300, currency: 'CHF' })
    await reverse(paid.id)
    expect(await owed()).toEqual({ amount: 54_300 - 600_000, currency: 'CHF' })
  })
})

/** Takes a report of one expense back, as accounting does. */
async function reverse(originalId: string): Promise<void> {
  await withCompany(server.deps.db, acme.id, async (tx) => {
    const [original] = await tx.select().from(report).where(eq(report.id, originalId))
    const [row] = await tx.select().from(expense).where(eq(expense.reportId, originalId))
    const [line] = await tx
      .select()
      .from(expenseLine)
      .where(eq(expenseLine.expenseId, row?.id ?? ''))
    if (!original || !row || !line) throw new Error('There is nothing to reverse')
    const minus = (amount: number | null) => 0 - (amount ?? 0)
    const [id, expenseId] = [randomUUID(), randomUUID()]
    const { companyId, ownerId, title, currency } = original
    await tx.insert(report).values({
      id,
      companyId,
      ownerId,
      title,
      currency,
      number: await nextNumber(tx, companyId, 'report'),
      state: 'reviewed',
      total: minus(original.total),
      reversesId: originalId,
    })
    await tx.insert(expense).values({
      id: expenseId,
      companyId,
      ownerId,
      reportId: id,
      kind: 'reversal',
      reversesId: row.id,
      currency: row.currency,
      currencyDigits: row.currencyDigits,
      amount: minus(row.amount),
      companyAmount: minus(row.companyAmount),
    })
    await tx.insert(expenseLine).values({
      ...line,
      id: randomUUID(),
      expenseId,
      gross: minus(line.gross),
      vat: minus(line.vat),
      bookedGross: minus(line.bookedGross),
      bookedVat: minus(line.bookedVat),
      bookedRecoverable: minus(line.bookedRecoverable),
    })
  })
}

describe('a report that is read', () => {
  test('shows its expenses, what they add up to, its way and who is waited for', async () => {
    const lunch = await acme.expense({ spentOn: '2026-12-01' })
    const hotel = await acme.expense({
      spentOn: '2026-12-02',
      merchant: 'Hôtel du Lac',
      country: 'FR',
      currency: 'EUR',
      amount: 10_000,
      companyAmount: 9_249,
      rate: '0.9249',
      rateSource: 'ecb',
      rateDay: '2026-12-02',
      lines: [{ vatRate: 0, vat: 0 }],
      taxes: [{ label: 'TVA', rate: 1000, amount: 909 }],
    })
    const trip = await acme.expense({ spentOn: '2026-12-03', kind: 'mileage', merchant: null, tripMetres: 62_000 })
    const id = await draftOf([lunch, hotel, trip])
    const draft = await read(id)
    expect(draft).toMatchObject({
      id,
      number: 1,
      title: 'Lyon supplier visit',
      single: false,
      state: 'draft',
      version: 1,
      currency: 'CHF',
      owner: { userId: olga.id, name: 'Olga' },
      total: 4650 + 9249 + 4650,
      totals: [
        { currency: 'CHF', amount: 9300 },
        { currency: 'EUR', amount: 10_000 },
      ],
      asSentInRound: null,
      // Who gets it once it is sent.
      waitingFor: ['Marc'],
      approvals: [],
      comments: [],
    })
    expect(draft.expenses.map((each: { id: string }) => each.id)).toEqual([lunch, hotel, trip])
    expect(draft.expenses[0]).toMatchObject({ lines: [{ vatRate: 810, gross: 4650, vat: 348 }], taxes: [], trip: null })
    expect(draft.expenses[1]).toMatchObject({
      amount: 10_000,
      currency: 'EUR',
      currencyDigits: 2,
      companyAmount: 9_249,
      rate: '0.9249',
      rateSource: 'ecb',
      rateDay: '2026-12-02',
      taxes: [{ label: 'TVA', rate: 1000, amount: 909 }],
    })
    expect(draft.expenses[2]).toMatchObject({ trip: { from: 'Geneva', to: 'Lausanne', metres: 62_000 } })

    await submit(id)
    const sent = await read(id, acme.marc)
    expect(sent).toMatchObject({ state: 'submitted', total: 18_549, waitingFor: ['Marc'] })
    expect(sent.steps).toMatchObject([
      { action: 'create', from: null, to: 'draft', by: { name: 'Olga' }, reason: null },
      { action: 'submit', from: 'draft', to: 'submitted', by: { name: 'Olga' } },
    ])
    await decide(id, 'refuse')
    const back = await read(id)
    expect(back.waitingFor).toEqual(['Marc'])
    expect(back.approvals).toMatchObject([
      { round: 1, level: 1, decision: 'refused', by: { name: 'Marc' }, actingFor: null, reason: 'Which client?' },
    ])
    // Whoever decided sees what was sent, and can do nothing with it.
    await olga.call('PATCH', `/reports/${id}`, { version: back.version, title: 'Changed since' })
    expect(await read(id, acme.marc)).toMatchObject({
      title: 'Lyon supplier visit',
      asSentInRound: 1,
      actions: [],
      waitingFor: [],
    })
  })

  test('says what each person can do now', async () => {
    const actions = async (id: string) => {
      const found: Record<string, string[] | null> = {}
      for (const name of ['olga', 'marc', 'alan', 'adam'] as const) {
        found[name] = (await read(id, acme[name])).actions ?? null
      }
      return found
    }
    const empty = await draftOf()
    expect(await actions(empty)).toEqual({ olga: ['edit', 'delete', 'comment'], marc: null, alan: null, adam: null })
    const id = await draftOf([await acme.expense()])
    expect((await read(id)).actions).toEqual(['edit', 'delete', 'submit', 'comment'])
    await submit(id)
    const none = { adam: null }
    expect(await actions(id)).toEqual({
      ...none,
      olga: ['withdraw', 'comment'],
      marc: ['approve', 'refuse', 'ask-correction', 'comment'],
      alan: ['comment'],
    })
    await decide(id, 'refuse')
    expect((await read(id)).actions).toEqual(['edit', 'submit', 'comment'])
    const seeded = async (state: Parameters<typeof seedReport>[3]['state']) =>
      actions((await seedReport(superDb, acme.id, olga.id, { state, expenses: [{}] })).id)
    // Marc approved them, and may still read them.
    const others = { ...none, olga: ['comment'], marc: ['comment'] }
    expect(await seeded('approved')).toEqual({ ...others, alan: ['correct', 'return', 'review', 'comment'] })
    expect(await seeded('reviewed')).toEqual({ ...others, alan: ['export', 'reverse', 'comment'] })
    expect(await seeded('exported')).toEqual({ ...others, alan: ['reimburse', 'reverse', 'comment'] })
    expect(await seeded('reimbursed')).toEqual({ ...none, olga: [], marc: [], alan: ['reverse'] })
  })

  test('is waited for by accounting once it is approved', async () => {
    const waiting = async (state: Parameters<typeof seedReport>[3]['state']) =>
      (await read((await seedReport(superDb, acme.id, olga.id, { state, expenses: [{}] })).id)).waitingFor
    expect(await waiting('approved')).toEqual(['Alan'])
    expect(await waiting('exported')).toEqual(['Alan'])
    expect(await waiting('reimbursed')).toEqual([])
  })
})

describe('a comment', () => {
  const comment = (who: Colleague, id: string, body: object) =>
    answerOf(who.call('POST', `/reports/${id}/comments`, body))

  test('on an expense is read with that expense, and one on the report with the report', async () => {
    const [lunch, train] = [
      await acme.expense({ spentOn: '2026-12-01' }),
      await acme.expense({ spentOn: '2026-12-02' }),
    ]
    const id = await draftOf([lunch, train])
    await submit(id)
    expect((await comment(acme.marc, id, { body: 'Who was there?\nAnd why?', expenseId: lunch })).status).toBe(201)
    expect((await comment(olga, id, { body: 'Two clients 👩‍💻', expenseId: lunch })).status).toBe(201)
    expect((await comment(acme.alan, id, { body: 'Which project?' })).status).toBe(201)
    const shown = await read(id, acme.marc)
    expect(shown.expenses[0].comments).toMatchObject([
      { by: { userId: acme.marc.id, name: 'Marc' }, body: 'Who was there?\nAnd why?', expenseId: lunch },
      { by: { name: 'Olga' }, body: 'Two clients 👩‍💻', expenseId: lunch },
    ])
    expect(shown.expenses[1].comments).toEqual([])
    expect(shown.comments).toMatchObject([{ by: { name: 'Alan' }, body: 'Which project?', expenseId: null }])
  })

  test('whose answer was lost is not written a second time', async () => {
    const lunch = await acme.expense()
    const id = await draftOf([lunch])
    await submit(id)
    const sent = { id: randomUUID(), body: 'Which project?', expenseId: lunch }
    const answers = await Promise.all([1, 2, 3].map(() => comment(acme.alan, id, sent)))
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 200, 201])
    for (const { body } of answers) expect(body).toEqual(answers[0]?.body)
    expect(answers[0]?.body).toMatchObject({ ...sent, by: { name: 'Alan' } })
    const isOfReport = eq(reportComment.reportId, id)
    expect(await superDb.$count(reportComment, isOfReport)).toBe(1)
    const told = and(eq(notice.companyId, acme.id), eq(notice.kind, 'comment-added'))
    expect(await superDb.$count(notice, told)).toBe(1)
    // The id says which comment it is, and not what it says, who wrote it or where.
    const taken = refused(409, 'ID_ALREADY_USED')
    expect(await comment(acme.alan, id, { ...sent, body: 'Another thing' })).toEqual(taken)
    expect(await comment(olga, id, sent)).toEqual(taken)
    expect(await comment(olga, await draftOf(), { id: sent.id, body: sent.body })).toEqual(taken)
    expect(await superDb.$count(reportComment, isOfReport)).toBe(1)
  })

  test('on an expense of another report, or of none, is refused', async () => {
    const [lunch, train] = [await acme.expense(), await acme.expense()]
    const id = await draftOf([lunch])
    await draftOf([train])
    for (const expenseId of [train, await acme.expense(), randomUUID()]) {
      expect(await comment(olga, id, { body: 'Hello', expenseId })).toEqual(refused(422, 'UNKNOWN_EXPENSE'))
    }
    expect(await superDb.$count(reportComment, eq(reportComment.reportId, id))).toBe(0)
  })

  test('on an expense that left the report stays with the report', async () => {
    const lunch = await acme.expense()
    const id = await draftOf([lunch])
    await comment(olga, id, { body: 'About the lunch', expenseId: lunch })
    await olga.call('PATCH', `/reports/${id}`, { version: 1, remove: [lunch] })
    expect((await read(id)).comments).toMatchObject([{ body: 'About the lunch', expenseId: lunch }])
  })

  test('tells the owner and whoever decided, but not of a draft', async () => {
    const lunch = await acme.expense()
    const id = await draftOf([lunch])
    await submit(id)
    await decide(id, 'refuse')
    const told = async () => {
      const rows = await superDb
        .select()
        .from(notice)
        .where(and(eq(notice.companyId, acme.id), eq(notice.kind, 'comment-added'), isNull(notice.readAt)))
      await superDb.delete(notice).where(eq(notice.companyId, acme.id))
      return rows.map(({ userId, reportId, data }) => ({ userId, reportId, data }))
    }
    await comment(olga, id, { body: 'I will add the client' })
    expect(await told()).toEqual([])
    await submit(id, 3)
    await told()
    await comment(acme.alan, id, { body: 'Thank you', expenseId: lunch })
    const about = { reportId: id, data: { expenseId: lunch } }
    const byId = (a: { userId: string }, b: { userId: string }) => a.userId.localeCompare(b.userId)
    expect((await told()).sort(byId)).toEqual(
      [
        { userId: olga.id, ...about },
        { userId: acme.marc.id, ...about },
      ].sort(byId),
    )
  })

  test('is plain text of 1 to 2,000 characters, and closed once the report is reimbursed', async () => {
    const id = await draftOf()
    for (const body of ['', ' \n ', 'x'.repeat(2001), 'Bell \u0007', 'Turned \u202e round', 'Hidden \u200b']) {
      expect(await comment(olga, id, { body }), JSON.stringify(body)).toEqual(refused(400, 'INVALID_REQUEST'))
    }
    expect((await comment(olga, id, { body: '👍'.repeat(2000) })).status).toBe(201)
    const paid = await seedReport(superDb, acme.id, olga.id, { state: 'reimbursed', expenses: [{}] })
    expect(await comment(olga, paid.id, { body: 'Thank you' })).toEqual(refused(409, 'COMMENTS_CLOSED'))
    const exported = await seedReport(superDb, acme.id, olga.id, { state: 'exported', expenses: [{}] })
    expect((await comment(olga, exported.id, { body: 'When?' })).status).toBe(201)
  })

  test('is one of at most 60 per hour and person', async () => {
    const id = await draftOf()
    const statuses: number[] = []
    for (let n = 0; n < 61; n++) statuses.push((await comment(olga, id, { body: 'Again' })).status)
    expect(statuses).toEqual([...Array(60).fill(201), 429])
    expect((await comment(acme.eli, id, { body: 'Hello' })).status).toBe(404)
  })
})

describe('a withdrawal', () => {
  test('gives the report back to its owner, while nobody has decided', async () => {
    const id = await draftOf([await acme.expense()])
    await submit(id)
    const withdraw = (version: number) => answerOf(olga.call('POST', `/reports/${id}/withdraw`, { version }))
    expect(await withdraw(1)).toEqual(refused(409, 'CHANGED_MEANWHILE'))
    expect(await withdraw(2)).toEqual({ status: 200, body: { version: 3 } })
    expect(await rowOf(id)).toMatchObject({ state: 'draft', round: 2 })
    await submit(id, 3)
    await decide(id, 'approve')
    // The person saw it before it was approved: that is what they are told, not that something changed.
    expect(await withdraw(4)).toEqual(refused(409, 'ALREADY_DECIDED'))
    expect(await actionsOf(superDb, acme.id)).toEqual([
      'report.submit',
      'report.withdraw',
      'report.submit',
      'report.approve',
    ])
  })

  test('and an approval at once: one wins', async () => {
    for (let round = 0; round < 20; round++) {
      const id = await draftOf([await acme.expense()])
      await submit(id)
      const withdraw = () => olga.call('POST', `/reports/${id}/withdraw`, { version: 2 })
      const approve = () =>
        decide(id, 'approve').then(
          () => true,
          () => false,
        )
      const [approved, withdrawn] =
        round % 2 ? await Promise.all([approve(), withdraw()]) : (await Promise.all([withdraw(), approve()])).reverse()
      const isWithdrawn = (withdrawn as Awaited<ReturnType<typeof withdraw>>).statusCode === 200
      expect(isWithdrawn).toBe(!approved)
      expect((await rowOf(id))?.state).toBe(isWithdrawn ? 'draft' : 'approved')
    }
  })
})

describe('the report of an expense that was sent on its own', () => {
  test('is neither changed nor deleted as a report', async () => {
    const lunch = await acme.expense()
    const { body } = await answerOf(sendAlone(lunch))
    const id = body.results[0].reportId
    const change = () => answerOf(olga.call('PATCH', `/reports/${id}`, { version: 2, add: [] }))
    expect(await change()).toEqual(refused(409, 'REPORT_IS_SINGLE'))
    await decide(id, 'refuse')
    expect(await change()).toEqual(refused(409, 'REPORT_IS_SINGLE'))
    expect(await answerOf(olga.call('DELETE', `/reports/${id}`))).toEqual(refused(409, 'REPORT_IS_SINGLE'))
    expect((await read(id)).actions).toEqual(['submit', 'comment'])
  })

  test('is left empty and hidden when the expense is put in a report', async () => {
    const [lunch, train] = [await acme.expense(), await acme.expense()]
    const { body } = await answerOf(sendAlone(lunch))
    const single = body.results[0].reportId
    const id = await draftOf([train])
    const add = () => answerOf(olga.call('PATCH', `/reports/${id}`, { version: 1, add: [lunch] }))
    // Not while it is sent.
    expect(await add()).toEqual(refused(409, 'EXPENSE_IN_REPORT'))
    await decide(single, 'refuse')
    expect((await add()).status).toBe(200)
    expect((await expenseRow(lunch))?.reportId).toBe(id)
    const { reports } = (await answerOf(olga.call('GET', '/reports'))).body
    expect(reports.map((each: { id: string }) => each.id)).toEqual([id])
    expect((await submit(id, 2)).statusCode).toBe(200)
    // The one it left cannot be sent again.
    expect(await answerOf(submit(single, 4))).toEqual(refused(422, 'REPORT_EMPTY'))
  })

  test('gives its expense to a new report too', async () => {
    const lunch = await acme.expense()
    const { body } = await answerOf(sendAlone(lunch))
    await decide(body.results[0].reportId, 'refuse')
    const id = await draftOf([lunch])
    expect((await expenseRow(lunch))?.reportId).toBe(id)
  })
})

test('nothing of another company is reached', async () => {
  const bravo = await reportCompany(superDb, server.call)
  const lunch = await acme.expense()
  const id = await draftOf([lunch])
  expect(await answerOf(bravo.olga.call('GET', `/reports/${id}`))).toEqual(refused(404, 'NOT_FOUND'))
  // Its ids are free here, and its expenses unknown.
  const body = { id, title: 'Same id', expenseIds: [] }
  expect((await bravo.olga.call('POST', '/reports', body)).statusCode).toBe(201)
  expect(await answerOf(bravo.olga.call('PATCH', `/reports/${id}`, { version: 1, add: [lunch] }))).toEqual(
    refused(422, 'UNKNOWN_EXPENSE'),
  )
  const rows = await superDb.select().from(report).where(eq(report.id, id))
  expect(rows.map(({ title }) => title).sort()).toEqual(['Lyon supplier visit', 'Same id'])
})

test('an edit under the lock of the report waits for its submission', async () => {
  const lunch = await acme.expense()
  const id = await draftOf([lunch])
  const locked = Promise.withResolvers<void>()
  const edit = withCompany(server.deps.db, acme.id, async (tx) => {
    const [row] = await lockReports(tx, [id])
    locked.resolve()
    await new Promise((resolve) => setTimeout(resolve, 50))
    if (row?.state !== 'draft') throw new Error('Too late')
    await tx.update(expense).set({ companyAmount: 5000 }).where(eq(expense.id, lunch))
  })
  await locked.promise
  expect(await answerOf(submit(id))).toMatchObject({ status: 200, body: { total: 5000 } })
  await edit
})
