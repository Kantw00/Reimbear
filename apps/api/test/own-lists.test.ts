import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createDb, type Db } from '../src/db/client.ts'
import { expense, receipt, report } from '../src/db/expense-schema.ts'
import { seedReport } from './support/expenses.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { answerOf, readFields, reportCompany } from './support/report-company.ts'
import { startTestServer } from './support/server.ts'

// What the lists of a person give so that a page does not ask for each thing by itself.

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

const idsOf = (list: { id: string }[]) => list.map(({ id }) => id).sort()

test('the open expenses are those in no report and those in a draft', async () => {
  const company = await reportCompany(superDb, server.call)
  const { olga, eli } = company
  const draft = await seedReport(superDb, company.id, olga.id, { state: 'draft', expenses: [{}, {}] })
  await seedReport(superDb, company.id, olga.id, { state: 'submitted', expenses: [{}] })
  await seedReport(superDb, company.id, eli.id, { state: 'draft', expenses: [{}] })
  const loose = await company.expense()
  const withdrawn = await company.expense()
  await superDb.update(expense).set({ withdrawnAt: new Date() }).where(eq(expense.id, withdrawn))

  const { status, body } = await answerOf(olga.call('GET', '/expenses?report=open'))
  expect(status).toBe(200)
  expect(idsOf(body.expenses)).toEqual([...draft.expenseIds, loose].sort())
  // Page by page, as any list.
  const first = await answerOf(olga.call('GET', '/expenses?report=open&limit=2'))
  const second = await answerOf(olga.call('GET', `/expenses?report=open&limit=2&before=${first.body.next}`))
  expect(idsOf([...first.body.expenses, ...second.body.expenses])).toEqual(idsOf(body.expenses))
  expect(second.body.next).toBeNull()
})

test('the receipts of the expenses come with them when they are asked for, as each is given alone', async () => {
  const company = await reportCompany(superDb, server.call)
  const { olga } = company
  const [read, unread] = [await company.receipt(readFields(['date'])), await company.receipt()]
  await superDb.update(receipt).set({ previewState: 'ready', pageCount: 1 }).where(eq(receipt.id, read))
  // Two expenses can have the same receipt, and one can have none.
  for (const receiptId of [read, read, unread, null]) await company.expense({ receiptId })

  const { body } = await answerOf(olga.call('GET', '/expenses?report=open&receipts=true'))
  const alone = await Promise.all(
    [read, unread].map(async (id) => (await answerOf(olga.call('GET', `/receipts/${id}`))).body),
  )
  expect(body.expenses).toHaveLength(4)
  expect(new Map(body.receipts.map((each: { id: string }) => [each.id, each]))).toEqual(
    new Map(
      alone.map(({ id, receivedAt, preview, reading }) => [
        id,
        { id, receivedAt, preview: { state: preview.state }, reading },
      ]),
    ),
  )
  expect(body.receipts).toHaveLength(2)
  expect((await answerOf(olga.call('GET', '/expenses'))).body).not.toHaveProperty('receipts')
  expect((await answerOf(olga.call('GET', '/expenses?report=none&receipts=yes'))).status).toBe(400)
})

test('the last reading of a receipt is the one that counts', async () => {
  const company = await reportCompany(superDb, server.call)
  const receiptId = await company.receipt(readFields())
  await superDb.execute(sql`insert into app.reading (company_id, receipt_id, state, reason, provider, created_at)
    values (${company.id}, ${receiptId}, 'failed', 'provider-down', 'anthropic', now() + interval '1 minute')`)
  await company.expense({ receiptId })
  const { body } = await answerOf(company.olga.call('GET', '/expenses?report=none&receipts=true'))
  expect(body.receipts).toMatchObject([{ reading: { state: 'failed', reason: 'provider-down', fields: null } }])
})

test('the list of reports says who has each one, when that is asked', async () => {
  const company = await reportCompany(superDb, server.call)
  const { olga, marc } = company
  const [sent, second] = [
    await seedReport(superDb, company.id, olga.id, { state: 'submitted', expenses: [{}] }),
    await seedReport(superDb, company.id, olga.id, { state: 'submitted', expenses: [{}] }),
  ]
  const { body } = await answerOf(olga.call('GET', '/reports?state=submitted&details=true'))
  expect(body.reports).toHaveLength(2)
  for (const { id, waitingFor, returned } of body.reports) {
    const { body: whole } = await answerOf(olga.call('GET', `/reports/${id}`))
    expect(waitingFor).toEqual(whole.waitingFor)
    expect(returned).toBeNull()
  }
  expect(body.reports[0].waitingFor).toEqual(['Marc'])

  // Whoever approved it at one level does not at the other.
  await superDb.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = 'replica'`)
    await tx.update(report).set({ level: 2, needsSecond: true }).where(eq(report.id, second.id))
    await tx.execute(sql`insert into app.approval (company_id, report_id, round, level, actor_id, decision)
      values (${company.id}, ${second.id}, 1, 1, ${marc.id}, 'approved')`)
  })
  const later = (await answerOf(olga.call('GET', '/reports?state=submitted&details=true'))).body.reports
  const nameOf = (id: string) => later.find((each: { id: string }) => each.id === id).waitingFor
  expect(nameOf(sent.id)).toEqual(['Marc'])
  expect(nameOf(second.id)).toEqual((await answerOf(olga.call('GET', `/reports/${second.id}`))).body.waitingFor)
  expect(nameOf(second.id)).not.toContain('Marc')

  const plain = (await answerOf(olga.call('GET', '/reports?state=submitted'))).body.reports[0]
  expect(plain).not.toHaveProperty('waitingFor')
  expect(plain).not.toHaveProperty('returned')
})

test('the list of drafts says which came back, and with what words', async () => {
  const company = await reportCompany(superDb, server.call)
  const { olga, marc } = company
  const sendAnd = async (then: (id: string, version: number) => Promise<unknown>) => {
    const { id } = await seedReport(superDb, company.id, olga.id, { state: 'submitted', expenses: [{}] })
    const [row] = await superDb.select().from(report).where(eq(report.id, id))
    await then(id, row?.version ?? 0)
    return id
  }
  const asked = await sendAnd((id, version) =>
    marc.call('POST', `/approvals/${id}/ask-correction`, { version, reason: 'Which customer was it?' }),
  )
  const refused = await sendAnd((id, version) =>
    marc.call('POST', `/approvals/${id}/refuse`, { version, reason: 'Not ours' }),
  )
  const takenBack = await sendAnd((id, version) => olga.call('POST', `/reports/${id}/withdraw`, { version }))
  const { id: fresh } = await seedReport(superDb, company.id, olga.id, { state: 'draft', expenses: [{}] })

  const { body } = await answerOf(olga.call('GET', '/reports?state=draft&details=true'))
  const returned = Object.fromEntries(
    body.reports.map((each: { id: string; returned: unknown }) => [each.id, each.returned]),
  )
  expect(returned).toEqual({
    [asked]: { action: 'ask-correction', reason: 'Which customer was it?' },
    [refused]: { action: 'refuse', reason: 'Not ours' },
    // Nobody returned it: its owner did it.
    [takenBack]: null,
    [fresh]: null,
  })
  expect(body.reports.every(({ waitingFor }: { waitingFor: string[] }) => waitingFor.length === 0)).toBe(true)
})
