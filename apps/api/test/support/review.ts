import { createHash, randomUUID } from 'node:crypto'
import type { Country, Role } from '@reimbear/core'
import { asc, eq } from 'drizzle-orm'
import { reading } from '../../src/db/accounting-schema.ts'
import type { Db } from '../../src/db/client.ts'
import { expense, expenseLine, receipt, report } from '../../src/db/expense-schema.ts'
import { auditEvent } from '../../src/db/schema.ts'
import { companyIn, type Person } from './mileage.ts'
import type { startTestServer } from './server.ts'

type Answer = { status: number; body: ReturnType<typeof JSON.parse> }
export type Reviewer = Person & { send(method: string, url: string, body?: object): Promise<Answer> }

/** A company, Swiss unless said, whose employee is Olga and whose accountant is Alan, with what tests ask of them. */
export async function reviewIn(
  server: Awaited<ReturnType<typeof startTestServer>>,
  superDb: Db,
  country: Country = 'CH',
) {
  const company = await companyIn(superDb, country)
  const join = async (name: string, roles: Role[]): Promise<Reviewer> => {
    const person = await company.person(name, roles)
    const send = async (method: string, url: string, body?: object) => {
      const { cookie } = person
      const answer = await server.call(method, `/api${url}`, { cookie, company: company.id, body })
      return { status: answer.statusCode, body: answer.body === '' ? null : answer.json() }
    }
    return { ...person, send }
  }
  const olga = await join('Olga', ['employee'])
  const alan = await join('Alan', ['accountant'])

  /** Completes the review of reports as the accountant sees them now. */
  const complete = async (...ids: string[]): Promise<Answer> => {
    const reports: { id: string; version: number }[] = []
    for (const id of ids) reports.push({ id, version: (await reportOf(superDb, id)).version })
    return alan.send('POST', '/review/complete', { reports })
  }
  return { id: company.id, join, olga, alan, complete }
}

export async function reportOf(superDb: Db, id: string) {
  const [row] = await superDb.select().from(report).where(eq(report.id, id))
  if (!row) throw new Error('The report was not found')
  return row
}

/** The expenses of a report, by amount, the largest first. */
export async function expensesOf(superDb: Db, reportId: string) {
  const rows = await superDb.select().from(expense).where(eq(expense.reportId, reportId))
  return rows.sort((a, b) => Math.abs(b.amount ?? 0) - Math.abs(a.amount ?? 0))
}

export function linesOf(superDb: Db, expenseId: string) {
  return superDb
    .select()
    .from(expenseLine)
    .where(eq(expenseLine.expenseId, expenseId))
    .orderBy(asc(expenseLine.position))
}

export async function eventsOf(superDb: Db, companyId: string) {
  const rows = await superDb
    .select()
    .from(auditEvent)
    .where(eq(auditEvent.companyId, companyId))
    .orderBy(auditEvent.seq)
  return rows.map(({ action, actorId, targetId, data }) => ({ action, actorId, targetId, data }))
}

/** Adds a receipt, and what was read on it if `fields` says so. */
export async function seedReceipt(
  superDb: Db,
  companyId: string,
  ownerId: string,
  input: { retainUntil?: string; fields?: object } = {},
): Promise<{ receiptId: string; readingId: string | null }> {
  const { retainUntil, fields } = input
  const receiptId = randomUUID()
  await superDb.insert(receipt).values({
    id: receiptId,
    companyId,
    ownerId,
    originalName: 'lunch.jpg',
    mediaType: 'image/jpeg',
    byteSize: 3,
    sha256: createHash('sha256').update(receiptId).digest(),
    objectKey: receiptId,
    lockedAt: new Date(),
    retainUntil: retainUntil ?? null,
  })
  if (!fields) return { receiptId, readingId: null }
  const readingId = randomUUID()
  await superDb
    .insert(reading)
    .values({ id: readingId, companyId, receiptId, state: 'done', provider: 'anthropic', fields })
  return { receiptId, readingId }
}
