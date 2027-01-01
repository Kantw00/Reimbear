import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { keepsTaxesAsPrinted, vatOf } from '@reimbear/core'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import { canonicalJson } from '../audit/canonical-json.ts'
import type { Member } from '../auth/guard.ts'
import { notFound, versionGuard } from '../business/ids.ts'
import type { Tx } from '../db/client.ts'
import {
  category,
  type ExpenseRow,
  expense,
  expenseChange,
  expenseLine,
  expenseTax,
  project,
  report,
} from '../db/expense-schema.ts'
import { lockExpenses } from '../db/locks.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { lineOf } from '../settings/schemas.ts'
import { accountingOf } from '../settings/service.ts'
import { lockForReview, requireApproved } from './service.ts'
import { type OwnPart, ownPartOf, reviewRows } from './table.ts'

/** How an accountant splits an expense. What a line leaves out is the VAT of its rate, or what the category says. */
export type SentLine = Pick<OwnPart, 'vatRate' | 'gross'> & {
  vat?: number | null
  account?: string | null
  vatAccount?: string | null
  recoveryPercent?: number | null
}
export type Correction = { version: number; categoryId?: string; projectId?: string | null; lines?: SentLine[] }

/** What an accountant can change of an expense. */
type Booking = Pick<ExpenseRow, 'categoryId' | 'projectId'> & { lines: OwnPart[] }

const ACCOUNT_LENGTH = 50

/**
 * Changes how an expense of an approved report is booked, and never what was paid. The report gets a new version, so
 * that whoever saw it before does not end its review.
 */
export async function correctExpense(deps: Deps, member: Member, id: string, { version, ...sent }: Correction) {
  const { companyId, userId } = member
  if (Object.keys(sent).length === 0) throw invalid()
  return withCompany(deps.db, companyId, async (tx) => {
    const { row, reportRow } = await lockApprovedExpense(tx, member, id)
    versionGuard(version, row.version)
    const before = await bookingOf(tx, row)
    const after = await correctedWith(tx, deps, row, before, sent)
    if (!isDeepStrictEqual(before, after)) {
      await writeBooking(tx, row, before, after)
      await tx
        .update(report)
        .set({ version: sql`${report.version} + 1` })
        .where(and(eq(report.companyId, companyId), eq(report.id, reportRow.id)))
      const changeId = randomUUID()
      const inReport = { reportId: reportRow.id, round: reportRow.round }
      const change = { id: changeId, companyId, expenseId: row.id, ...inReport, actorId: userId }
      await tx.insert(expenseChange).values({ ...change, before, after })
      const sha256 = createHash('sha256').update(canonicalJson({ before, after }), 'utf8').digest('hex')
      await deps.audit.recordEvent(tx, {
        companyId,
        actorId: userId,
        action: 'report.correct',
        targetId: reportRow.id,
        data: { expenseId: row.id, changeId, sha256 },
      })
    }
    const [shown] = await reviewRows(tx, deps, companyId, [row.id])
    if (!shown) throw new Error('The expense was not found after its correction')
    return shown
  })
}

async function lockApprovedExpense(tx: Tx, member: Member, id: string) {
  const [seen] = await tx
    .select({ reportId: expense.reportId })
    .from(expense)
    .where(and(eq(expense.companyId, member.companyId), eq(expense.id, id)))
  if (!seen?.reportId) throw notFound()
  const reportRow = await lockForReview(tx, member, seen.reportId)
  const [row] = await lockExpenses(tx, [id])
  // It can have left the report before the lock. One that was never sent is known to its owner alone.
  if (!reportRow || row?.reportId !== reportRow.id || row.lockedAt === null) throw notFound()
  return { row, reportRow: requireApproved(reportRow) }
}

async function bookingOf(tx: Tx, { companyId, id, categoryId, projectId }: ExpenseRow): Promise<Booking> {
  const lines = await tx
    .select()
    .from(expenseLine)
    .where(and(eq(expenseLine.companyId, companyId), eq(expenseLine.expenseId, id)))
    .orderBy(asc(expenseLine.position))
  return { categoryId, projectId, lines: lines.map(ownPartOf) }
}

async function correctedWith(
  tx: Tx,
  deps: Deps,
  row: ExpenseRow,
  before: Booking,
  sent: Omit<Correction, 'version'>,
): Promise<Booking> {
  const { companyId } = row
  // Ids come from the client in capitals too, and the database gives them back in small letters.
  const categoryId = sent.categoryId?.toLowerCase() ?? before.categoryId
  const projectId = sent.projectId === undefined ? before.projectId : (sent.projectId?.toLowerCase() ?? null)
  // What the expense had already may have been archived since.
  if (
    categoryId !== null &&
    categoryId !== before.categoryId &&
    !(await isOffered(tx, category, companyId, categoryId))
  )
    throw new ApiError(422, 'UNKNOWN_CATEGORY')
  if (projectId !== null && projectId !== before.projectId && !(await isOffered(tx, project, companyId, projectId)))
    throw new ApiError(422, 'UNKNOWN_PROJECT')
  if (!sent.lines) return { categoryId, projectId, lines: before.lines }

  const lines = sent.lines.map(lineWith)
  if (lines.reduce((sum, { gross }) => sum + gross, 0) !== row.amount) throw new ApiError(422, 'LINES_DO_NOT_ADD_UP')
  // Only a trip can be worth nothing, or less.
  if (lines.some(({ gross }) => Math.sign(gross) !== Math.sign(row.amount ?? 0))) throw invalid()
  if (lines.some(({ vatRate }) => vatRate !== 0) && (await isPrinted(tx, deps, row))) {
    throw new ApiError(422, 'TAXES_IN_WRONG_PLACE')
  }
  return { categoryId, projectId, lines }
}

/**
 * Whether the taxes of an expense stay as printed: what was paid to another state, and what was sent before the company
 * had rates. In a line too, such a tax would be counted twice.
 */
async function isPrinted(tx: Tx, deps: Deps, { companyId, id, country }: ExpenseRow): Promise<boolean> {
  if (keepsTaxesAsPrinted(country, await accountingOf(tx, deps, companyId))) return true
  return (await tx.$count(expenseTax, and(eq(expenseTax.companyId, companyId), eq(expenseTax.expenseId, id)))) > 0
}

function lineWith({ vatRate, gross, vat, account, vatAccount, recoveryPercent }: SentLine): OwnPart {
  if (typeof vat === 'number' && vat > 0 && (vat > gross || vatRate === 0)) throw invalid()
  return {
    vatRate,
    gross,
    vat: vat ?? vatOf(gross, vatRate).vat,
    account: account == null ? null : lineOf(account, ACCOUNT_LENGTH),
    vatAccount: vatAccount == null ? null : lineOf(vatAccount, ACCOUNT_LENGTH),
    recoveryPercent: recoveryPercent ?? null,
  }
}

async function isOffered(
  tx: Tx,
  table: typeof category | typeof project,
  companyId: string,
  id: string,
): Promise<boolean> {
  return (await tx.$count(table, and(eq(table.companyId, companyId), eq(table.id, id), isNull(table.archivedAt)))) === 1
}

async function writeBooking(tx: Tx, { companyId, id }: ExpenseRow, before: Booking, after: Booking): Promise<void> {
  const { categoryId, projectId, lines } = after
  await tx
    .update(expense)
    .set({ categoryId, projectId, version: sql`${expense.version} + 1`, updatedAt: sql`now()` })
    .where(and(eq(expense.companyId, companyId), eq(expense.id, id)))
  if (isDeepStrictEqual(before.lines, lines)) return
  await tx.delete(expenseLine).where(and(eq(expenseLine.companyId, companyId), eq(expenseLine.expenseId, id)))
  await tx
    .insert(expenseLine)
    .values(lines.map((line, index) => ({ companyId, expenseId: id, position: index + 1, ...line })))
}

function invalid(): ApiError {
  return new ApiError(400, 'INVALID_REQUEST')
}
