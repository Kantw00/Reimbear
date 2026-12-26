import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type { Db } from '../../src/db/client.ts'
import { inDays } from '../support/payments.ts'
import { addExpenses, addReports, type LargeCompany } from '../support/two-years.ts'
import type { Who } from './reads.ts'

/** A change that a person waits for. `prepare` adds what it uses up, and gives the request with what must come back. */
export type Change = {
  name: string
  who: Who
  prepare: () => Promise<{ url: string; body?: object; isDone: (answer: Answer) => boolean }>
}
type Answer = { status: number; body: ReturnType<typeof JSON.parse> }

const allDone = (count: number) => (answer: Answer) =>
  answer.status === 200 &&
  answer.body.results.length === count &&
  answer.body.results.every(({ code }: { code: string | null }) => code === null)

export function changesOf(superDb: Db, company: LargeCompany): Change[] {
  const { people, employee } = company
  const seen = async (table: 'report' | 'expense', ids: readonly string[]) => {
    const rows = await superDb.execute<{ id: string; version: number }>(
      sql`select id, version from ${sql.raw(`app.${table}`)}
        where company_id = ${company.id} and id in (${sql.join(
          ids.map((id) => sql`${id}`),
          sql`, `,
        )})`,
    )
    return rows.rows
  }
  const waiting = (state: 'draft' | 'submitted' | 'approved' | 'reviewed', count: number, size: number) =>
    addReports(superDb, company, { state, owners: [employee], size, count })
  const payment = async () => ({
    id: randomUUID(),
    executeOn: inDays(1),
    reportIds: await addReports(superDb, company, { state: 'exported', owners: people, size: 2 }),
    byHand: [],
  })
  return [
    {
      name: 'send ten expenses',
      who: 'employee',
      prepare: async () => {
        const expenses = await seen('expense', await addExpenses(superDb, company, employee, 10))
        return { url: '/api/expenses/submit', body: { expenses, explanations: [] }, isDone: allDone(10) }
      },
    },
    {
      name: 'send a report of fifty expenses',
      who: 'employee',
      prepare: async () => {
        const [report] = await seen('report', await waiting('draft', 1, 50))
        const body = { version: report?.version, explanations: [] }
        return { url: `/api/reports/${report?.id}/submit`, body, isDone: ({ status }) => status === 200 }
      },
    },
    {
      name: 'approve ten reports',
      who: 'manager',
      prepare: async () => {
        const reports = await seen('report', await waiting('submitted', 10, 5))
        return { url: '/api/approvals/approve', body: { reports }, isDone: allDone(10) }
      },
    },
    {
      name: 'complete the review of fifty expenses',
      who: 'accountant',
      prepare: async () => {
        const reports = await seen('report', await waiting('approved', 10, 5))
        return { url: '/api/review/complete', body: { reports }, isDone: allDone(10) }
      },
    },
    {
      name: 'prepare an export of 500 entries',
      who: 'accountant',
      prepare: async () => {
        const body = { id: randomUUID(), reportIds: await waiting('reviewed', 100, 5) }
        return { url: '/api/exports', body, isDone: ({ status }) => status === 201 }
      },
    },
    {
      name: 'prepare a payment for fifty people',
      who: 'accountant',
      prepare: async () => ({ url: '/api/payments', body: await payment(), isDone: ({ status }) => status === 201 }),
    },
  ]
}
