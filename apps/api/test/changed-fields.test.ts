import { randomUUID } from 'node:crypto'
import type { ReceiptFields } from '@reimbear/reading'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readingSettings } from '../src/db/accounting-schema.ts'
import { createDb, type Db } from '../src/db/client.ts'
import type { ReadingState } from '../src/reading/service.ts'
import { createTestDatabase, type TestDatabase } from './support/postgres.ts'
import { readFields, reportCompany } from './support/report-company.ts'
import { startTestServer } from './support/server.ts'

// A person can change every field that was read. This follows such a change to whoever approves, through the routes.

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

/**
 * Olga sends a lunch of CHF 47.50 on its own, with a receipt on which this was read. Marc is her manager. `state` is that
 * of the key of the company.
 */
async function lunchWith(read: ReceiptFields | null, state: ReadingState = 'working') {
  const company = await reportCompany(superDb, server.call)
  await superDb.insert(readingSettings).values({ companyId: company.id, state })
  const { olga, marc } = company
  const { categories } = (await olga.call('GET', '/categories')).json()
  const id = randomUUID()
  const lunch = {
    id,
    spentOn: '2026-12-01',
    merchant: 'Café du Port',
    country: 'CH',
    currency: 'CHF',
    amount: 4750,
    lines: [{ vatRate: 810, gross: 4750 }],
    categoryId: categories.find((each: { kind: string | null }) => each.kind === 'office')?.id ?? categories.at(-1).id,
    receiptId: await company.receipt(read),
  }
  const made = await olga.call('POST', '/expenses', lunch)
  expect(made.statusCode, made.body).toBe(201)
  const expenses = [{ id, version: made.json().version }]
  const sent = await olga.call('POST', '/expenses/submit', { expenses, explanations: [] })
  const [{ reportId, code }] = sent.json().results
  expect(code, sent.body).toBeNull()

  const report = (await marc.call('GET', `/reports/${reportId}`)).json()
  const { reports } = (await marc.call('GET', '/approvals')).json()
  const waiting = reports.find((each: { id: string }) => each.id === reportId)
  const together = await marc.call('POST', '/approvals/approve', {
    reports: [{ id: reportId, version: waiting.version }],
  })
  return { findings: report.expenses[0].findings, waiting, together: together.json().results }
}

test('whoever approves sees what was read and what was sent instead, before they can approve it', async () => {
  const { findings, waiting, together } = await lunchWith(readFields())
  const changed = findings.find(({ kind }: { kind: string }) => kind === 'differs-from-reading')
  expect(changed.detail.fields).toContainEqual({ field: 'amount', read: '46.50', sent: '47.50' })
  expect(waiting).toMatchObject({ single: true, flagged: true })
  expect(waiting.findings).toContainEqual({ kind: 'differs-from-reading', level: 'warn', count: 1 })
  expect(together).toMatchObject([{ code: 'OPEN_IT_FIRST' }])
})

test.each<ReadingState>(['working', 'untested', 'refused', 'no-credit'])(
  'whoever approves sees that nothing was read, and that the person typed it all, with a key that is %s',
  async (state) => {
    const { findings, waiting, together } = await lunchWith(null, state)
    // Without fields: it is about all of them.
    expect(findings).toContainEqual(expect.objectContaining({ kind: 'typed-by-hand', level: 'warn' }))
    expect(waiting.flagged).toBe(true)
    expect(together).toMatchObject([{ code: 'OPEN_IT_FIRST' }])
  },
)

test('in a company that has no receipt read, everything is typed, and can be approved together', async () => {
  const { findings, waiting, together } = await lunchWith(null, 'off')
  expect(findings).toEqual([])
  expect(waiting).toMatchObject({ flagged: false, findings: [] })
  expect(together).toMatchObject([{ code: null }])
})
