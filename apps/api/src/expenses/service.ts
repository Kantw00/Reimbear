import { isDeepStrictEqual } from 'node:util'
import { and, desc, eq, inArray, isNull, or, type SQL, sql } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { cursorTime, decodeCursor, encodeCursor } from '../business/cursor.ts'
import { type Created, createOnce, notFound, versionGuard } from '../business/ids.ts'
import type { Tx } from '../db/client.ts'
import { type ExpenseRow, expense, expenseLine, expenseTax, report as reportTable } from '../db/expense-schema.ts'
import { lockExpenses, lockReports } from '../db/locks.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError, sqlstateOf } from '../errors.ts'
import { deleteReceiptOf } from '../receipts/delete.ts'
import { type ListedReceipt, listedReceipts } from '../receipts/listed.ts'
import { heldAccountingOf } from '../settings/service.ts'
import {
  type Content,
  type Dropped,
  type ExpenseInput,
  lineOf,
  purchaseWith,
  sameCase,
  taxOf,
  tripWith,
} from './content.ts'
import { requirePlaceForExpense, withinHourlyLimit } from './limits.ts'
import { type ExpenseView, isOwn, ownExpense, partsOf, viewsOf } from './view.ts'

/** How many expenses a report holds at most. */
const REPORT_SIZE = 500

/**
 * The expenses of the person, from the last one that they made: all, those in no report (`none`), those that are still
 * with them, in no report or in a draft (`open`), or those of one report. `receipts` gives the receipts of the page too.
 */
export async function listExpenses(
  deps: Deps,
  member: Member,
  { report, receipts, before, limit }: { report?: string; receipts?: boolean; before?: string; limit: number },
): Promise<{ expenses: ExpenseView[]; receipts?: ListedReceipt[]; next: string | null }> {
  const { companyId, userId } = member
  const start = before === undefined ? undefined : decodeCursor(before)
  return withCompany(deps.db, companyId, async (tx) => {
    const rows = await tx
      .select({ row: expense, at: cursorTime(expense.createdAt) })
      .from(expense)
      .where(
        and(
          isOwn(companyId, userId),
          report === undefined ? undefined : isWhere(tx, member, report),
          start && sql`(${expense.createdAt}, ${expense.id}) < (${start.at}::timestamptz, ${start.id}::uuid)`,
        ),
      )
      .orderBy(desc(expense.createdAt), desc(expense.id))
      .limit(limit + 1)
    const page = rows.slice(0, limit)
    const last = page.at(-1)
    const receiptIds = new Set(page.map(({ row }) => row.receiptId).filter((id) => id !== null))
    return {
      expenses: await viewsOf(
        tx,
        deps,
        member,
        page.map(({ row }) => row),
      ),
      ...(receipts && { receipts: await listedReceipts(tx, companyId, [...receiptIds]) }),
      next: last && rows.length > limit ? encodeCursor({ at: last.at, id: last.row.id }) : null,
    }
  })
}

function isWhere(tx: Tx, { companyId, userId }: Member, where: string): SQL | undefined {
  if (where === 'none') return isNull(expense.reportId)
  if (where !== 'open') return eq(expense.reportId, where)
  const drafts = tx
    .select({ id: reportTable.id })
    .from(reportTable)
    .where(and(eq(reportTable.companyId, companyId), eq(reportTable.ownerId, userId), eq(reportTable.state, 'draft')))
  return or(isNull(expense.reportId), inArray(expense.reportId, drafts))
}

export async function readExpense(deps: Deps, member: Member, id: string): Promise<ExpenseView> {
  return withCompany(deps.db, member.companyId, async (tx) => {
    const view = await viewOwn(tx, deps, member, id)
    if (!view) throw notFound()
    return view
  })
}

/** Creates a purchase, in a draft or in no report. */
export async function createExpense(
  deps: Deps,
  member: Member,
  input: ExpenseInput & { id: string },
): Promise<{ created: Created; view: ExpenseView }> {
  return withinHourlyLimit(deps, member, () => create(deps, member, input))
}

async function create(
  deps: Deps,
  member: Member,
  { id, ...input }: ExpenseInput & { id: string },
): Promise<{ created: Created; view: ExpenseView }> {
  const { companyId, userId: ownerId } = member
  const reportId = sameCase(input.reportId ?? null)
  return changing(deps, companyId, async (tx) => {
    const created = await createOnce(tx, { table: expense, id, ownerId }, async (tx) => {
      await requirePlaceForExpense(tx, companyId, ownerId)
      await lockDrafts(tx, member, { from: null, to: reportId })
      const settings = await heldAccountingOf(tx, companyId)
      const { columns, lines, taxes } = await purchaseWith(tx, { settings, ownerId }, input, null)
      await tx.insert(expense).values({ id, companyId, ownerId, reportId, kind: 'purchase', ...columns })
      await insertLines(tx, companyId, id, lines)
      await insertTaxes(tx, companyId, id, taxes)
    })
    const view = await viewOwn(tx, deps, member, id)
    // The person used the id for a trip, or withdrew the expense.
    if (view?.row.kind !== 'purchase') throw new ApiError(409, 'ID_ALREADY_USED')
    return { created, view }
  })
}

/** Changes an expense while its report is a draft. `dropped` is what went without being asked for. */
export async function changeExpense(
  deps: Deps,
  member: Member,
  id: string,
  { version, ...input }: ExpenseInput & { version: number },
): Promise<ExpenseView & { dropped: Dropped | null }> {
  const { companyId, userId: ownerId } = member
  return changing(deps, companyId, async (tx) => {
    const row = await lockOwn(tx, member, id, sameCase(input.reportId))
    versionGuard(version, row.version)
    const [stored] = await partsOf(tx, companyId, [row])
    if (!stored) throw new Error('The parts of the expense were not read')

    // Held, like for a new one: how taxes are written down does not change between this and the writing.
    const settings = await heldAccountingOf(tx, companyId)
    const content = stored.trip
      ? await tripWith(tx, input, stored)
      : await purchaseWith(tx, { settings, ownerId }, input, stored)
    await tx
      .update(expense)
      .set({
        ...content.columns,
        reportId: input.reportId === undefined ? row.reportId : sameCase(input.reportId),
        version: sql`${expense.version} + 1`,
        updatedAt: new Date(),
      })
      .where(and(eq(expense.companyId, companyId), eq(expense.id, row.id)))
    await replaceParts(tx, stored, content)

    const view = await viewOwn(tx, deps, member, id)
    if (!view) throw new Error('The expense was not found after its change')
    return { ...view, dropped: content.dropped }
  })
}

/** Deletes an expense with its receipt, or withdraws it if it was ever submitted: what others have seen is kept. */
export async function deleteExpense(deps: Deps, member: Member, id: string): Promise<void> {
  const { companyId, userId } = member
  await changing(deps, companyId, async (tx) => {
    const row = await lockOwn(tx, member, id, undefined)
    const isThis = and(eq(expense.companyId, companyId), eq(expense.id, row.id))
    if (row.lockedAt === null) {
      await tx.delete(expense).where(isThis)
      return deleteReceiptOf(tx, deps, row)
    }
    const now = new Date()
    await tx
      .update(expense)
      .set({ withdrawnAt: now, reportId: null, version: sql`${expense.version} + 1`, updatedAt: now })
      .where(isThis)
    const event = { companyId, actorId: userId, action: 'expense.withdrawn', targetId: row.id }
    await deps.audit.recordEvent(tx, row.reportId === null ? event : { ...event, data: { reportId: row.reportId } })
  })
}

/** Runs a change, and answers as this file does when the database refuses it first. */
async function changing<T>(deps: Deps, companyId: string, change: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    return await withCompany(deps.db, companyId, change)
  } catch (error) {
    if (sqlstateOf(error) === 'RB011') throw new ApiError(409, 'REPORT_NOT_DRAFT')
    throw error
  }
}

async function viewOwn(tx: Tx, deps: Deps, member: Member, id: string): Promise<ExpenseView | undefined> {
  const row = await ownExpense(tx, member, id)
  if (!row) return undefined
  const [view] = await viewsOf(tx, deps, member, [row])
  return view
}

/**
 * Locks an expense of this person with the reports that it leaves and joins, and returns it as it is now. `joins` is
 * undefined when it stays where it is.
 */
async function lockOwn(tx: Tx, member: Member, id: string, joins: string | null | undefined): Promise<ExpenseRow> {
  const seen = await ownExpense(tx, member, id)
  if (!seen) throw notFound()
  await lockDrafts(tx, member, { from: seen.reportId, to: joins === undefined ? seen.reportId : joins })
  const [locked] = await lockExpenses(tx, [id])
  if (!locked || locked.withdrawnAt !== null) throw notFound()
  // Without this, a report that nobody locked would lose an expense.
  if (locked.reportId !== seen.reportId) throw new ApiError(409, 'CHANGED_MEANWHILE')
  return locked
}

/** Locks the report that an expense leaves and the one that it joins, which must both be drafts of this person. */
async function lockDrafts(
  tx: Tx,
  { companyId, userId: ownerId }: Member,
  { from, to }: { from: string | null; to: string | null },
): Promise<void> {
  const reports = await lockReports(
    tx,
    [from, to].filter((id) => id !== null),
  )
  const joined = reports.find(({ id }) => id === to)
  if (to !== null && joined?.ownerId !== ownerId) throw new ApiError(422, 'UNKNOWN_REPORT')
  if (reports.some(({ state }) => state !== 'draft')) throw new ApiError(409, 'REPORT_NOT_DRAFT')
  if (!joined || from === to) return
  // It was made for one expense, and stays empty once that one has left.
  if (joined.single) throw new ApiError(409, 'REPORT_IS_SINGLE')
  const held = await tx.$count(expense, and(eq(expense.companyId, companyId), eq(expense.reportId, joined.id)))
  if (held >= REPORT_SIZE) throw new ApiError(422, 'REPORT_FULL')
}

/**
 * Writes the lines and the taxes where they are not as before. The account that an accountant chose for a line goes
 * with it, and with the category that it was chosen under.
 */
async function replaceParts(
  tx: Tx,
  { row, lines, taxes }: Pick<ExpenseView, 'row' | 'lines' | 'taxes'>,
  content: Content,
): Promise<void> {
  const { companyId, id: expenseId } = row
  if (
    row.categoryId !== content.columns.categoryId ||
    !isDeepStrictEqual(lines.map(lineOf), content.lines.map(lineOf))
  ) {
    await tx.delete(expenseLine).where(and(eq(expenseLine.companyId, companyId), eq(expenseLine.expenseId, expenseId)))
    await insertLines(tx, companyId, expenseId, content.lines)
  }
  if (!isDeepStrictEqual(taxes.map(taxOf), content.taxes.map(taxOf))) {
    await tx.delete(expenseTax).where(and(eq(expenseTax.companyId, companyId), eq(expenseTax.expenseId, expenseId)))
    await insertTaxes(tx, companyId, expenseId, content.taxes)
  }
}

async function insertLines(tx: Tx, companyId: string, expenseId: string, lines: Content['lines']): Promise<void> {
  if (lines.length === 0) return
  const rows = lines.map((line, index) => ({ companyId, expenseId, position: index + 1, ...lineOf(line) }))
  await tx.insert(expenseLine).values(rows)
}

async function insertTaxes(tx: Tx, companyId: string, expenseId: string, taxes: Content['taxes']): Promise<void> {
  if (taxes.length === 0) return
  const rows = taxes.map((tax, index) => ({ companyId, expenseId, position: index + 1, ...taxOf(tax) }))
  await tx.insert(expenseTax).values(rows)
}
