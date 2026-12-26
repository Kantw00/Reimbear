import { createHash, randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { canonicalJson } from '../src/audit/canonical-json.ts'
import { createDb, type Db } from '../src/db/client.ts'
import {
  exchangeRate,
  expense,
  expenseRule,
  mileageTrip,
  receipt,
  report,
  reportSubmission,
  ruleFinding,
} from '../src/db/expense-schema.ts'
import { auditEvent } from '../src/db/schema.ts'
import { withCompany } from '../src/db/with-company.ts'
import { moveReport } from '../src/reports/engine.ts'
import { type ExpenseInput, seedCategory, seedExpense } from './support/expenses.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import {
  answerOf,
  type Colleague,
  type ReportCompany,
  readFields,
  refused,
  reportCompany,
} from './support/report-company.ts'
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

async function draftOf(expenseIds: string[], title = 'Lyon supplier visit'): Promise<string> {
  const id = randomUUID()
  expect((await olga.call('POST', '/reports', { id, title, expenseIds })).statusCode).toBe(201)
  return id
}
const read = async (id: string, who = olga) => (await answerOf(who.call('GET', `/reports/${id}`))).body
const submit = (id: string, version = 1, explanations: object[] = []) =>
  answerOf(olga.call('POST', `/reports/${id}/submit`, { version, explanations }))
const rowOf = async (id: string) => (await superDb.select().from(report).where(eq(report.id, id)))[0]
const expenseRow = async (id: string) => (await superDb.select().from(expense).where(eq(expense.id, id)))[0]
const submissionsOf = (id: string) =>
  superDb.select().from(reportSubmission).where(eq(reportSubmission.reportId, id)).orderBy(reportSubmission.round)
const refuse = (id: string, who = acme.marc) =>
  withCompany(server.deps.db, acme.id, (tx) =>
    moveReport(tx, server.deps, {
      companyId: acme.id,
      reportId: id,
      action: 'refuse',
      by: { as: 'approver', userId: who.id, actingFor: null },
      reason: 'Which client?',
    }),
  )
const addRule = (rule: Omit<typeof expenseRule.$inferInsert, 'companyId'>) =>
  superDb.insert(expenseRule).values({ companyId: acme.id, ...rule })
const kindsOf = (shown: { findings: { kind: string }[] }) => shown.findings.map(({ kind }) => kind)

/** A lunch of CHF 46.50 whose category allows CHF 40. */
async function dearLunch(level: 'warn' | 'block', input: ExpenseInput = {}): Promise<{ id: string; ruleId: string }> {
  const categoryId = await seedCategory(superDb, acme.id)
  const ruleId = randomUUID()
  await addRule({ id: ruleId, kind: 'limit', categoryId, amount: 4000, level })
  return { id: await acme.expense({ categoryId, ...input }), ruleId }
}

describe('a submission', () => {
  test('takes a report the whole way to its approver, and back to its owner', async () => {
    const receiptId = await acme.receipt()
    const [lunch, train] = [await acme.expense({ receiptId }), await acme.expense({ amount: 1200 })]
    const id = await draftOf([lunch, train])
    expect(await submit(id)).toEqual({ status: 200, body: { total: 5850, changedAmounts: [], version: 2 } })

    expect(await rowOf(id)).toMatchObject({ state: 'submitted', level: 1, round: 1, total: 5850, needsSecond: false })
    for (const each of [lunch, train]) expect((await expenseRow(each))?.lockedAt).toBeInstanceOf(Date)
    const [kept] = await superDb.select().from(receipt).where(eq(receipt.id, receiptId))
    expect(kept?.lockedAt).toBeInstanceOf(Date)
    // Switzerland keeps the books for ten years: article 958f of the Code of Obligations.
    // https://www.fedlex.admin.ch/eli/cc/27/317_321_377/en#art_958_f
    expect(kept?.retainUntil).toBe(`${new Date().getFullYear() + 10}-12-31`)

    expect(await submit(id, 2)).toEqual(refused(409, 'REPORT_NOT_DRAFT'))
    expect(await answerOf(olga.call('PATCH', `/expenses/${lunch}`, { version: 2, note: 'Late' }))).toEqual(
      refused(409, 'REPORT_NOT_DRAFT'),
    )
    const firstLock = kept?.lockedAt
    expect((await olga.call('POST', `/reports/${id}/withdraw`, { version: 2 })).statusCode).toBe(200)
    expect((await olga.call('PATCH', `/expenses/${lunch}`, { version: 2, note: 'In time' })).statusCode).toBe(200)
    expect((await submit(id, 3)).status).toBe(200)
    const [again] = await superDb.select().from(receipt).where(eq(receipt.id, receiptId))
    expect(again?.lockedAt).toEqual(firstLock)
    expect((await submissionsOf(id)).map(({ round, total }) => ({ round, total }))).toEqual([
      { round: 1, total: 5850 },
      { round: 2, total: 5850 },
    ])
  })

  test('needs an expense, and the version that the person saw', async () => {
    const id = await draftOf([])
    expect(await submit(id)).toEqual(refused(422, 'REPORT_EMPTY'))
    expect(await submit(id, 2)).toEqual(refused(409, 'CHANGED_MEANWHILE'))
  })

  test('says what each expense lacks', async () => {
    const withGuests = await seedCategory(superDb, acme.id, { needsAttendees: true })
    const whole = await acme.expense()
    const nameless = await acme.expense({ merchant: null, spentOn: null })
    const alone = await acme.expense({ categoryId: withGuests })
    const id = await draftOf([whole, nameless, alone])
    const { status, body } = await submit(id)
    expect({ status, code: body.code }).toEqual({ status: 422, code: 'EXPENSES_INCOMPLETE' })
    const byId = new Map(body.expenses.map((each: { id: string; missing: string[] }) => [each.id, each.missing]))
    expect(byId).toEqual(
      new Map([
        [nameless, ['spentOn', 'merchant']],
        [alone, ['attendees']],
      ]),
    )
    expect(await rowOf(id)).toMatchObject({ state: 'draft', version: 1 })
    expect(await expenseRow(whole)).toMatchObject({ lockedAt: null })
  })

  test('asks for each doubtful field that was read and that nobody confirmed', async () => {
    const receiptId = await acme.receipt(readFields(['total', 'date']))
    const lunch = await acme.expense({ receiptId, confirmedFields: ['date'] })
    const id = await draftOf([lunch])
    expect(await submit(id)).toEqual({
      status: 422,
      body: { code: 'UNCONFIRMED_FIELDS', expenses: [{ id: lunch, fields: ['total'] }] },
    })
    const change = { version: 2, confirmedFields: ['date', 'total'] }
    expect((await olga.call('PATCH', `/expenses/${lunch}`, change)).statusCode).toBe(200)
    expect((await submit(id)).status).toBe(200)
    expect((await expenseRow(lunch))?.readingId).not.toBeNull()
    expect(kindsOf((await read(id, acme.marc)).expenses[0])).toContain('doubted-by-reading')
  })

  test('is refused by a rule that blocks, and kept with an explanation by one that warns', async () => {
    const blocked = await dearLunch('block')
    const first = await draftOf([blocked.id])
    const answer = await submit(first)
    expect(answer).toMatchObject({
      status: 422,
      body: { code: 'RULE_BLOCKS', findings: [{ expenseId: blocked.id, kind: 'limit', level: 'block' }] },
    })
    expect(answer.body.findings).toHaveLength(1)
    expect(await superDb.$count(ruleFinding, eq(ruleFinding.companyId, acme.id))).toBe(0)

    const warned = await dearLunch('warn', { spentOn: '2026-12-02' })
    const second = await draftOf([warned.id])
    const text = 'The only place that was open.\nThe client agreed.'
    expect((await submit(second, 1, [{ expenseId: warned.id, kind: 'limit', text }])).status).toBe(200)
    const [shown] = (await read(second, acme.marc)).expenses
    expect(shown.findings.find(({ kind }: { kind: string }) => kind === 'limit')).toMatchObject({
      level: 'warn',
      explanation: text,
      rule: { kind: 'limit', max: 4000, currency: 'CHF' },
    })
  })

  test('takes no explanation twice, of another expense, or that hides something', async () => {
    const lunch = await dearLunch('warn')
    const id = await draftOf([lunch.id])
    const said = { expenseId: lunch.id, kind: 'limit', text: 'Why not' }
    for (const explanations of [
      [said, said],
      [{ ...said, expenseId: randomUUID() }],
      [{ ...said, text: 'Hidden \u200b' }],
      [{ ...said, kind: 'other' }],
    ]) {
      expect(await submit(id, 1, explanations)).toEqual(refused(400, 'INVALID_REQUEST'))
    }
  })

  test('never tells whose expense the other one of a duplicate is', async () => {
    await addRule({ kind: 'duplicate', level: 'block' })
    const [mine, theirs] = [await acme.receipt(), randomUUID()]
    const [file] = await superDb.select().from(receipt).where(eq(receipt.id, mine))
    if (!file) throw new Error('The receipt was not found')
    await superDb.insert(receipt).values({ ...file, id: theirs, ownerId: acme.eli.id, objectKey: theirs })
    await seedExpense(superDb, acme.id, acme.eli.id, { receiptId: theirs, lockedAt: new Date() })
    const lunch = await acme.expense({ receiptId: mine })
    const { body } = await submit(await draftOf([lunch]))
    expect(body.findings).toMatchObject([{ expenseId: lunch, kind: 'duplicate', otherExpenseId: null }])
    // One of their own is named, so that they find it.
    const [own, twin] = [await acme.expense({ amount: 900 }), await acme.expense({ amount: 900 })]
    const answer = await submit(await draftOf([own]))
    expect(answer.body.findings).toMatchObject([{ expenseId: own, kind: 'duplicate', otherExpenseId: twin }])
  })

  test('of hundreds of expenses with one receipt is sent, and can be read', { timeout: 120_000 }, async () => {
    // The merchant was doubtful and is confirmed, the currency and the amount are changed.
    const receiptId = await acme.receipt(readFields(['merchant']))
    const categoryId = await seedCategory(superDb, acme.id)
    await addRule({ kind: 'limit', categoryId, amount: 1, level: 'warn' })
    await addRule({ kind: 'max-delay', days: 1, level: 'warn' })
    // Each breaks all that it can, so that there are more findings than one query can store.
    const alike = (index: number) => {
      const amount = 1000 + index
      const typed = { currency: 'EUR', companyAmount: amount, rate: '1', rateSource: 'typed' } as const
      const lines = [{ vatRate: 1234, gross: amount, vat: 1 }]
      return acme.expense({
        receiptId,
        categoryId,
        amount,
        ...typed,
        lines,
        merchant: 'Café du Port',
        confirmedFields: ['merchant'],
      })
    }
    const sentBefore = await alike(0)
    const held: string[] = []
    for (let index = 1; index <= 500; index++) held.push(await alike(index))
    // Created after the others, and still the one that matters most: it may be paid already.
    const sentLast = await alike(501)
    for (const each of [sentBefore, sentLast]) expect((await submit(await draftOf([each]))).status).toBe(200)

    const id = await draftOf(held)
    expect((await submit(id)).status).toBe(200)
    // In a second round, those beside it were sent before as well.
    expect((await olga.call('POST', `/reports/${id}/withdraw`, { version: 2 })).statusCode).toBe(200)
    expect((await submit(id, 3)).status).toBe(200)
    const inRound = and(eq(ruleFinding.reportId, id), eq(ruleFinding.round, 2))
    const stored = await superDb.select().from(ruleFinding).where(inRound)
    const duplicatesOf = Map.groupBy(
      stored.filter(({ kind }) => kind === 'duplicate'),
      ({ expenseId }) => expenseId,
    )
    expect(stored).toHaveLength(500 * 17)
    expect(duplicatesOf.size).toBe(500)
    for (const [expenseId, found] of duplicatesOf) {
      const others = found.map(({ otherExpenseId }) => otherExpenseId)
      expect(new Set(others).size).toBe(10)
      expect(others).toEqual(expect.arrayContaining([sentBefore, sentLast]))
      expect(others).not.toContain(expenseId)
    }
    const [, kept] = await submissionsOf(id)
    const content = kept?.content as { expenses: { findings: object[] }[] }
    expect(content.expenses.flatMap(({ findings }) => findings)).toHaveLength(stored.length)
    expect((await read(id)).expenses).toHaveLength(500)
  })

  test('of hundreds of expenses with one receipt says so when the rule blocks', { timeout: 120_000 }, async () => {
    await addRule({ kind: 'duplicate', level: 'block' })
    const receiptId = await acme.receipt()
    const categoryId = await seedCategory(superDb, acme.id)
    const held: string[] = []
    for (let index = 0; index < 300; index++) held.push(await acme.expense({ receiptId, categoryId }))
    const { status, body } = await submit(await draftOf(held))
    expect({ status, code: body.code }).toEqual({ status: 422, code: 'RULE_BLOCKS' })
    expect(new Set(body.findings.map(({ expenseId }: { expenseId: string }) => expenseId)).size).toBe(300)
  })
})

describe('what was sent', () => {
  test('is judged by the rules of that day: one that changed since changes nothing', async () => {
    const { id: lunch, ruleId } = await dearLunch('warn')
    const id = await draftOf([lunch])
    await submit(id)
    const before = (await read(id, acme.marc)).expenses[0].findings
    expect(before.map(({ kind }: { kind: string }) => kind)).toContain('limit')
    await superDb.update(expenseRule).set({ amount: 100_000 }).where(eq(expenseRule.id, ruleId))
    expect((await read(id, acme.marc)).expenses[0].findings).toEqual(before)
    expect((await read(id)).expenses[0].findings).toEqual(before)
    // Back in the hands of its owner, it is judged by the rules of now.
    await refuse(id)
    expect(kindsOf((await read(id)).expenses[0])).not.toContain('limit')
    expect((await read(id, acme.marc)).expenses[0].findings).toEqual(before)
  })

  test('in round 1 can be read after round 2, its SHA-256 in the log', async () => {
    const receiptId = await acme.receipt()
    const lunch = await acme.expense({ receiptId })
    const id = await draftOf([lunch])
    await submit(id)
    await refuse(id)
    const change = { version: 2, amount: 5000, lines: [{ vatRate: 810, gross: 5000 }], receiptId: null }
    expect((await olga.call('PATCH', `/expenses/${lunch}`, change)).statusCode).toBe(200)
    expect(await read(id, acme.marc)).toMatchObject({
      asSentInRound: 1,
      total: 4650,
      expenses: [{ amount: 4650, receiptId }],
    })
    expect((await submit(id, 3)).body).toMatchObject({ total: 5000 })

    const rounds = await submissionsOf(id)
    const amounts = rounds.map(
      ({ content }) => (content as { expenses: { row: { amount: number } }[] }).expenses[0]?.row.amount,
    )
    expect(amounts).toEqual([4650, 5000])
    const file = createHash('sha256').update(receiptId).digest('hex')
    expect(rounds[0]?.content).toMatchObject({ title: 'Lyon supplier visit', expenses: [{ receiptSha256: file }] })
    const events = await superDb
      .select({ data: auditEvent.data })
      .from(auditEvent)
      .where(and(eq(auditEvent.companyId, acme.id), eq(auditEvent.action, 'report.submit')))
      .orderBy(auditEvent.seq)
    const hashes = rounds.map(({ content }) => createHash('sha256').update(canonicalJson(content)).digest('hex'))
    expect(events.map(({ data }) => (data as { sha256: string }).sha256)).toEqual(hashes)
    expect(rounds.map(({ sha256 }) => sha256.toString('hex'))).toEqual(hashes)
  })

  test('in one report says nothing of the same expense in another', async () => {
    const { id: lunch } = await dearLunch('warn')
    const { body } = await answerOf(
      olga.call('POST', '/expenses/submit', { expenses: [{ id: lunch, version: 1 }], explanations: [] }),
    )
    const single = body.results[0].reportId
    expect(kindsOf((await read(single, acme.marc)).expenses[0])).toContain('limit')
    await refuse(single)
    const cheaper = { version: 2, amount: 3000, lines: [{ vatRate: 810, gross: 3000 }] }
    expect((await olga.call('PATCH', `/expenses/${lunch}`, cheaper)).statusCode).toBe(200)
    // Both reports are in their first round when the expense is sent in them.
    const id = await draftOf([lunch])
    expect((await submit(id)).status).toBe(200)
    for (const who of [acme.marc, olga]) expect(kindsOf((await read(id, who)).expenses[0])).not.toContain('limit')
    const { body: queue } = await answerOf(acme.marc.call('GET', '/approvals'))
    expect(queue.reports).toMatchObject([{ id }])
    expect(kindsOf(queue.reports[0])).not.toContain('limit')
  })
})

describe('the amounts of a submission', () => {
  const publish = (day: string, chf: string) =>
    superDb.insert(exchangeRate).values({ source: 'ecb', day, currency: 'CHF', perEuro: chf })

  test('an expense of this morning gets the rate of its day, published since', async () => {
    await publish('2026-11-30', '0.9200')
    const id = randomUUID()
    const { categoryId } = (await expenseRow(await acme.expense())) ?? {}
    const hotel = { id, spentOn: '2026-12-01', merchant: 'Hôtel du Lac', categoryId, country: 'FR' }
    const made = await answerOf(olga.call('POST', '/expenses', { ...hotel, currency: 'EUR', amount: 10_000 }))
    expect(made).toMatchObject({ status: 201, body: { companyAmount: 9200, rateDay: '2026-11-30' } })
    await publish('2026-12-01', '0.9300')
    const reportId = await draftOf([id])
    expect((await submit(reportId)).body).toMatchObject({
      total: 9300,
      changedAmounts: [{ expenseId: id, from: 9200, to: 9300 }],
    })
    expect(await expenseRow(id)).toMatchObject({ companyAmount: 9300, rate: '0.93', rateDay: '2026-12-01' })
    // Then it no longer moves.
    await superDb.update(exchangeRate).set({ perEuro: '0.5' }).where(eq(exchangeRate.day, '2026-12-01'))
    expect(await read(reportId, acme.marc)).toMatchObject({ total: 9300 })
  })

  test('what the person said of the rate stays', async () => {
    const said = { country: 'FR', currency: 'EUR', amount: 10_000, companyAmount: 9_999, rateDay: null } as const
    const card = await acme.expense({ ...said, rate: null, rateSource: 'card', lines: [{ vatRate: 0, vat: 0 }] })
    expect((await submit(await draftOf([card]))).body).toMatchObject({ total: 9_999, changedAmounts: [] })
  })

  test('a trip gets its place in the year, and the amount that goes with it', async () => {
    // 62 km at CHF 0.75, which was estimated at CHF 50.
    const trip = await acme.expense({ kind: 'mileage', merchant: null, amount: 5000, tripMetres: 62_000 })
    const { body } = await submit(await draftOf([trip]))
    expect(body).toMatchObject({ total: 4650, changedAmounts: [{ expenseId: trip, from: 5000, to: 4650 }] })
    const [driven] = await superDb.select().from(mileageTrip).where(eq(mileageTrip.expenseId, trip))
    expect(driven).toMatchObject({ metresBefore: 0 })
  })

  test('an edit at the same moment is in or out, never half', async () => {
    for (let round = 0; round < 12; round++) {
      const lunch = await acme.expense()
      const id = await draftOf([lunch])
      const change = { version: 2, amount: 9000, lines: [{ vatRate: 810, gross: 9000 }] }
      const edit = () => answerOf(olga.call('PATCH', `/expenses/${lunch}`, change))
      const [edited, sent] =
        round % 2 ? await Promise.all([edit(), submit(id)]) : (await Promise.all([submit(id), edit()])).reverse()
      expect(sent?.status).toBe(200)
      const isIn = edited?.status === 200
      if (!isIn) expect(edited).toEqual(refused(409, 'REPORT_NOT_DRAFT'))
      const total = isIn ? 9000 : 4650
      expect(sent?.body.total).toBe(total)
      expect(await expenseRow(lunch)).toMatchObject({ amount: total, companyAmount: total })
      const [kept] = await submissionsOf(id)
      expect(kept).toMatchObject({
        total,
        content: { expenses: [{ row: { amount: total }, lines: [{ gross: total }] }] },
      })
    }
  })
})
