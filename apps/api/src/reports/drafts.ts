import { nextState } from '@reimbear/core'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { type Created, createOnce, notFound, versionGuard } from '../business/ids.ts'
import type { Tx } from '../db/client.ts'
import { nextNumber } from '../db/counters.ts'
import { type ExpenseRow, expense, type ReportRow, report, reportStep } from '../db/expense-schema.ts'
import { lockExpenses, lockReports } from '../db/locks.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { sameCase } from '../expenses/content.ts'
import { isOwn } from '../expenses/view.ts'
import { nameWithin } from '../mileage/texts.ts'
import { accountingOf } from '../settings/service.ts'
import { moveReport } from './engine.ts'
import { countSending } from './limits.ts'

/** How many expenses a report holds at most. */
const REPORT_SIZE = 500
const TITLE_LENGTH = 200

export type NewReport = { id: string; title: string; expenseIds: string[] }
export type ReportChanges = { version: number; title?: string; add?: string[]; remove?: string[] }

/** Makes a draft of these expenses, or of none yet. */
export async function createReport(
  deps: Deps,
  member: Member,
  { id, title, expenseIds }: NewReport,
): Promise<{ created: Created; report: Pick<ReportRow, 'id' | 'number' | 'version'> }> {
  const { companyId, userId: ownerId } = member
  const name = nameWithin(title, TITLE_LENGTH)
  const ids = distinct(expenseIds)
  if (ids.length > REPORT_SIZE) throw new ApiError(422, 'REPORT_FULL')
  return withCompany(deps.db, companyId, async (tx) => {
    const created = await createOnce(tx, { table: report, id, ownerId }, async (tx) => {
      const joining = joiningFrom(ids, await lockMoving(tx, member, ids), null)
      const { currency } = await accountingOf(tx, deps, companyId)
      await insertDraft(tx, { id, companyId, ownerId, title: name, currency, single: false })
      await moveExpenses(tx, companyId, joining, id)
    })
    const [stored] = await tx
      .select({ id: report.id, number: report.number, version: report.version })
      .from(report)
      .where(isReport(companyId, id))
    if (!stored) throw new Error('The report was not found after it was made')
    return { created, report: stored }
  })
}

/** Renames a draft, and moves expenses into it and out of it. */
export async function changeReport(
  deps: Deps,
  member: Member,
  reportId: string,
  { version, title, add = [], remove = [] }: ReportChanges,
): Promise<{ version: number }> {
  const { companyId } = member
  const id = sameCase(reportId)
  const name = title === undefined ? undefined : nameWithin(title, TITLE_LENGTH)
  const [toAdd, toRemove] = [distinct(add), distinct(remove)]
  if (toAdd.some((each) => toRemove.includes(each))) throw new ApiError(400, 'INVALID_REQUEST')
  return withCompany(deps.db, companyId, async (tx) => {
    const locked = await lockMoving(tx, member, [...toAdd, ...toRemove], id)
    const row = ownDraft(locked.reports, member, id)
    versionGuard(version, row.version)

    const joining = joiningFrom(toAdd, locked, id)
    const leaving = toRemove.map((each) => {
      const found = locked.expenses.get(each)
      if (found?.reportId !== id) throw new ApiError(422, 'UNKNOWN_EXPENSE')
      return found
    })
    const held = await tx.$count(expense, and(eq(expense.companyId, companyId), eq(expense.reportId, id)))
    if (joining.length > 0 && held + joining.length - leaving.length > REPORT_SIZE) {
      throw new ApiError(422, 'REPORT_FULL')
    }
    await moveExpenses(tx, companyId, leaving, null)
    await moveExpenses(tx, companyId, joining, id)
    const after = version + 1
    await tx
      .update(report)
      .set({ version: after, ...(name !== undefined && { title: name }) })
      .where(isReport(companyId, id))
    return { version: after }
  })
}

/** Deletes a draft that nobody else has seen. Its expenses are kept, and wait with their owner. */
export async function deleteReport(deps: Deps, member: Member, reportId: string): Promise<void> {
  const { companyId, userId: actorId } = member
  const id = sameCase(reportId)
  await withCompany(deps.db, companyId, async (tx) => {
    const { round, number } = ownDraft(await lockReports(tx, [id]), member, id)
    // Each time that it comes back to its owner starts a round.
    if (round > 1) throw new ApiError(409, 'REPORT_WAS_SUBMITTED')
    await moveExpenses(tx, companyId, await lockHeld(tx, companyId, id), null)
    await tx.delete(report).where(isReport(companyId, id))
    await deps.audit.recordEvent(tx, { companyId, actorId, action: 'report.delete', targetId: id, data: { number } })
  })
}

/** Gives a report back to its owner while nobody has decided on it in this round. */
export async function withdrawReport(
  deps: Deps,
  { companyId, userId }: Member,
  id: string,
  version: number,
): Promise<{ version: number }> {
  await countSending(deps, userId)
  const after = await withCompany(deps.db, companyId, async (tx) => {
    const [row] = await lockReports(tx, [id])
    if (row?.ownerId !== userId) throw notFound()
    // A decision changes the version too, and it is what the person needs to know.
    if (!nextState(row.state, 'withdraw', row)) throw new ApiError(409, 'ALREADY_DECIDED')
    return moveReport(tx, deps, { companyId, reportId: id, action: 'withdraw', by: { as: 'owner', userId }, version })
  })
  deps.outbox.dispatchSoon()
  return { version: after.version }
}

/** Adds an empty draft, with the next number of the company, and the first step of its way. */
export async function insertDraft(
  tx: Tx,
  input: Pick<ReportRow, 'id' | 'companyId' | 'ownerId' | 'title' | 'currency' | 'single'>,
): Promise<ReportRow> {
  const { companyId, ownerId: actorId } = input
  const number = await nextNumber(tx, companyId, 'report')
  const [row] = await tx
    .insert(report)
    .values({ ...input, number })
    .returning()
  if (!row) throw new Error('The report was not made')
  await tx
    .insert(reportStep)
    .values({ companyId, reportId: row.id, round: 1, action: 'create', toState: 'draft', actorId })
  return row
}

/**
 * Moves expenses that are locked, with the reports that they leave, into a draft or out of every report. A single
 * report that an expense leaves is another version of itself: it can no longer be sent.
 */
export async function moveExpenses(
  tx: Tx,
  companyId: string,
  rows: readonly ExpenseRow[],
  reportId: string | null,
): Promise<void> {
  if (rows.length === 0) return
  const ids = rows.map(({ id }) => id)
  await tx
    .update(expense)
    .set({ reportId, version: sql`${expense.version} + 1`, updatedAt: new Date() })
    .where(and(eq(expense.companyId, companyId), inArray(expense.id, ids)))
  const left = rows.map((row) => row.reportId).filter((id) => id !== null)
  if (reportId === null || left.length === 0) return
  await tx
    .update(report)
    .set({ version: sql`${report.version} + 1` })
    .where(and(eq(report.companyId, companyId), inArray(report.id, left)))
}

/** Locks the expenses that a report holds. The report is locked already, so none joins it or leaves it meanwhile. */
export async function lockHeld(tx: Tx, companyId: string, reportId: string): Promise<ExpenseRow[]> {
  const held = await tx
    .select({ id: expense.id })
    .from(expense)
    .where(and(eq(expense.companyId, companyId), eq(expense.reportId, reportId)))
  return lockExpenses(
    tx,
    held.map(({ id }) => id),
  )
}

type Locked = { reports: ReportRow[]; expenses: ReadonlyMap<string, ExpenseRow> }

/** Locks these expenses of the person, the reports that hold them, and the one that they join if it is there already. */
async function lockMoving(
  tx: Tx,
  { companyId, userId }: Member,
  ids: readonly string[],
  joinedId?: string,
): Promise<Locked> {
  const seen =
    ids.length === 0
      ? []
      : await tx
          .select({ id: expense.id, reportId: expense.reportId })
          .from(expense)
          .where(and(isOwn(companyId, userId), inArray(expense.id, [...ids])))
  const reportIds = [joinedId ?? null, ...seen.map(({ reportId }) => reportId)].filter((id) => id !== null)
  const reports = await lockReports(tx, [...new Set(reportIds)])
  const rows = await lockExpenses(
    tx,
    seen.map(({ id }) => id),
  )
  return { reports, expenses: new Map(rows.filter((row) => row.withdrawnAt === null).map((row) => [row.id, row])) }
}

/**
 * Those of the expenses that are not in the report `joinedId` yet, and may join it. One that was sent on its own and
 * came back leaves the report that was made for it.
 */
function joiningFrom(ids: readonly string[], { reports, expenses }: Locked, joinedId: string | null): ExpenseRow[] {
  return ids.flatMap((id) => {
    const row = expenses.get(id)
    if (!row) throw new ApiError(422, 'UNKNOWN_EXPENSE')
    if (row.reportId === null) return [row]
    if (row.reportId === joinedId) return []
    // One that is not among the locked reports was joined meanwhile.
    const left = reports.find((each) => each.id === row.reportId)
    if (!left?.single || left.state !== 'draft') throw new ApiError(409, 'EXPENSE_IN_REPORT')
    return [row]
  })
}

/** The report among those that are locked, when this person may change it as a report. */
function ownDraft(reports: readonly ReportRow[], { userId }: Member, id: string): ReportRow {
  const row = reports.find((each) => each.id === id)
  if (row?.ownerId !== userId) throw notFound()
  if (row.single) throw new ApiError(409, 'REPORT_IS_SINGLE')
  if (row.state !== 'draft') throw new ApiError(409, 'REPORT_NOT_DRAFT')
  return row
}

const isReport = (companyId: string, id: string) => and(eq(report.companyId, companyId), eq(report.id, id))

function distinct(ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => sameCase(id)))]
}
