import { and, eq, sql } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { notFound } from '../business/ids.ts'
import type { Tx } from '../db/client.ts'
import { type ExpenseRow, expense, fileRemoval, type ReceiptRow, receipt } from '../db/expense-schema.ts'
import { lockExpenses, lockReports } from '../db/locks.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError, sqlstateOf } from '../errors.ts'
import { receiptPages } from './access.ts'

/** An expense that took the receipt meanwhile, and two transactions that wait for each other. */
const TRY_AGAIN: readonly (string | undefined)[] = ['23503', '40P01']
const ATTEMPTS = 3

/**
 * Deletes a receipt that was never submitted, and takes it out of the expenses that hold it. Its files leave the store
 * seven days later, so that no backup of the database is ahead of its files.
 */
export async function deleteReceipt(deps: Deps, member: Member, id: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await withCompany(deps.db, member.companyId, (tx) => deleteIn(tx, deps, member, id))
    } catch (error) {
      if (attempt === ATTEMPTS || !TRY_AGAIN.includes(sqlstateOf(error))) throw error
    }
  }
}

async function deleteIn(tx: Tx, deps: Deps, { companyId, userId }: Member, id: string): Promise<void> {
  const isThis = and(eq(receipt.companyId, companyId), eq(receipt.id, id), eq(receipt.ownerId, userId))
  const holds = and(eq(expense.companyId, companyId), eq(expense.receiptId, id))
  const holders = await tx.select({ id: expense.id, reportId: expense.reportId }).from(expense).where(holds)
  await lockReports(
    tx,
    holders.flatMap(({ reportId }) => reportId ?? []),
  )
  await lockExpenses(
    tx,
    holders.map((holder) => holder.id),
  )
  // A submission locks the receipt in the transaction that moves the report, so this comes after the locks.
  const [found] = await tx.select().from(receipt).where(isThis).for('update')
  if (!found) throw notFound()
  if (found.lockedAt) throw new ApiError(409, 'RECEIPT_LOCKED')

  await tx
    .update(expense)
    .set({ receiptId: null, readingId: null, version: sql`${expense.version} + 1`, updatedAt: sql`now()` })
    .where(holds)
  await remove(tx, deps, found)
}

/** Deletes the receipt of an expense that was just deleted, unless it was sent before or another expense holds it. */
export async function deleteReceiptOf(tx: Tx, deps: Deps, { companyId, receiptId }: ExpenseRow): Promise<void> {
  if (receiptId === null) return
  const [found] = await tx
    .select()
    .from(receipt)
    .where(and(eq(receipt.companyId, companyId), eq(receipt.id, receiptId)))
    .for('update')
  if (!found || found.lockedAt) return
  const holds = and(eq(expense.companyId, companyId), eq(expense.receiptId, receiptId))
  if ((await tx.$count(expense, holds)) === 0) await remove(tx, deps, found)
}

/** Deletes a receipt that is locked by this transaction and that no expense holds. */
async function remove(tx: Tx, deps: Deps, found: ReceiptRow): Promise<void> {
  const { companyId, id, ownerId } = found
  const files = [found, ...(await receiptPages(tx, id))]
  await tx.insert(fileRemoval).values(
    files.map(({ objectKey, byteSize }) => {
      return { companyId, objectKey, byteSize, reason: 'deleted' as const, removeAfter: sql`now() + interval '7 days'` }
    }),
  )
  await tx.delete(receipt).where(and(eq(receipt.companyId, companyId), eq(receipt.id, id)))
  await deps.audit.recordEvent(tx, { companyId, actorId: ownerId, action: 'receipt.deleted', targetId: id })
}
