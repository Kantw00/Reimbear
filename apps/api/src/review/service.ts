import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { stillAllowed } from '../auth/still-allowed.ts'
import { notFound, versionGuard } from '../business/ids.ts'
import type { Tx } from '../db/client.ts'
import { expense, expenseLine, type ReportRow } from '../db/expense-schema.ts'
import { lockExpenses, lockReports } from '../db/locks.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { notify } from '../notices/notify.ts'
import { isCorrected } from '../reports/corrected.ts'
import { moveReport } from '../reports/engine.ts'
import { heldAccountingOf } from '../settings/service.ts'
import { BOOKING_PROBLEMS, type Booked, type BookingProblem, bookExpense, chartOf } from './booking.ts'
import { keepReceipts } from './retention.ts'

/** A report as the person saw it. */
export type Seen = { id: string; version: number }

type LineProblems = { expenseId: string; position: number; problems: BookingProblem[] }

/** Why the review of a report was not completed. */
export const REVIEW_REFUSALS = [...BOOKING_PROBLEMS, 'CHANGED_MEANWHILE', 'REPORT_NOT_APPROVED'] as const
export type Reviewed = { id: string; code: (typeof REVIEW_REFUSALS)[number] | null; lines: LineProblems[] }

/**
 * Books the expenses of approved reports and ends their review, each report in its own transaction: one that is refused
 * holds up no other. The code says why, with the lines to mend, and is null for a report that is reviewed now.
 */
export async function completeReviews(deps: Deps, member: Member, reports: readonly Seen[]): Promise<Reviewed[]> {
  const results: Reviewed[] = []
  for (const seen of reports) results.push(await completeReview(deps, member, seen))
  deps.outbox.dispatchSoon()
  return results
}

async function completeReview(deps: Deps, member: Member, { id, version }: Seen): Promise<Reviewed> {
  const { companyId, userId } = member
  return withCompany(deps.db, companyId, async (tx) => {
    const row = await lockForReview(tx, member, id)
    if (row?.state !== 'approved') return { id, code: 'REPORT_NOT_APPROVED', lines: [] }
    if (row.version !== version) return { id, code: 'CHANGED_MEANWHILE', lines: [] }

    const settings = await heldAccountingOf(tx, companyId)
    const lines = await bookingsOf(tx, companyId, row.id, settings)
    const stopped = lines.filter(({ problems }) => problems.length > 0)
    const code = BOOKING_PROBLEMS.find((problem) => stopped.some(({ problems }) => problems.includes(problem)))
    if (code) {
      return {
        id,
        code,
        lines: stopped.map(({ expenseId, position, problems }) => ({ expenseId, position, problems })),
      }
    }

    await writeBookings(tx, companyId, lines)
    await keepReceipts(tx, settings, row.id)
    const by = { as: 'accountant', userId } as const
    await moveReport(tx, deps, { companyId, reportId: row.id, action: 'review', by, version })
    // Once for the whole review, however many values were changed in it.
    if (await isCorrected(tx, row)) {
      const data = { single: String(row.single) }
      await notify(tx, deps, {
        ...{ companyId, kind: 'report-corrected', reportId: row.id, data },
        ...{ to: [row.ownerId], actorId: userId },
      })
    }
    return { id, code: null, lines: [] }
  })
}

/** Gives an approved report back to its owner, with the reason. */
export async function returnReport(
  deps: Deps,
  member: Member,
  { id, version }: Seen,
  reason: string,
): Promise<Pick<ReportRow, 'state' | 'version'>> {
  const { companyId, userId } = member
  const after = await withCompany(deps.db, companyId, async (tx) => {
    const row = await lockForReview(tx, member, id)
    if (!row) throw notFound()
    versionGuard(version, requireApproved(row).version)
    const by = { as: 'accountant', userId } as const
    return moveReport(tx, deps, { companyId, reportId: row.id, action: 'return', by, version, reason })
  })
  deps.outbox.dispatchSoon()
  return { state: after.state, version: after.version }
}

/**
 * Locks a report and returns it as it is now, for someone who may review reports. It is undefined when there is none,
 * or when it was never sent: only its owner is told of such a draft.
 */
export async function lockForReview(tx: Tx, member: Member, id: string): Promise<ReportRow | undefined> {
  const [row] = await lockReports(tx, [id])
  await stillAllowed(tx, member, 'report.review')
  if (row?.companyId !== member.companyId) return undefined
  // Each time that a report comes back, it starts a round.
  return row.state === 'draft' && row.round === 1 ? undefined : row
}

export function requireApproved(row: ReportRow): ReportRow {
  if (row.state !== 'approved') throw new ApiError(409, 'REPORT_NOT_APPROVED')
  return row
}

type LineToBook = LineProblems & { id: string; booked: Booked }

async function bookingsOf(
  tx: Tx,
  companyId: string,
  reportId: string,
  settings: Parameters<typeof bookExpense>[2],
): Promise<LineToBook[]> {
  const inReport = and(eq(expense.companyId, companyId), eq(expense.reportId, reportId))
  const held = await tx.select({ id: expense.id }).from(expense).where(inReport)
  const ids = held.map(({ id }) => id)
  const expenses = await lockExpenses(tx, ids)
  const lines = await tx
    .select()
    .from(expenseLine)
    .where(and(eq(expenseLine.companyId, companyId), inArray(expenseLine.expenseId, ids)))
    .orderBy(asc(expenseLine.position))
  const linesOf = Map.groupBy(lines, ({ expenseId }) => expenseId)
  const chart = await chartOf(tx, companyId)
  return expenses.flatMap((row) => {
    const own = linesOf.get(row.id) ?? []
    return bookExpense(row, own, settings, chart).flatMap((booking, index) => {
      const line = own[index]
      return line ? [{ id: line.id, expenseId: row.id, position: line.position, ...booking }] : []
    })
  })
}

/** In one statement: a report can hold thousands of lines. */
async function writeBookings(tx: Tx, companyId: string, lines: readonly LineToBook[]): Promise<void> {
  const rows = JSON.stringify(lines.map(({ id, booked }) => ({ id, ...booked })))
  const booked = sql`jsonb_to_recordset(${rows}::jsonb) as booked (
    id uuid, gross bigint, vat bigint, recoverable bigint, percent smallint,
    account text, "accountName" text, "vatAccount" text, "vatAccountName" text
  )`
  await tx
    .update(expenseLine)
    .set({
      bookedGross: sql`booked.gross`,
      bookedVat: sql`booked.vat`,
      bookedRecoverable: sql`booked.recoverable`,
      bookedPercent: sql`booked.percent`,
      bookedAccount: sql`booked.account`,
      bookedAccountName: sql`booked."accountName"`,
      bookedVatAccount: sql`booked."vatAccount"`,
      bookedVatAccountName: sql`booked."vatAccountName"`,
    })
    .from(booked)
    .where(and(eq(expenseLine.companyId, companyId), sql`${expenseLine.id} = booked.id`))
}
