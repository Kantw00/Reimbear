import { todayIn } from '@reimbear/core'
import { and, asc, eq, inArray, isNull, lt, or } from 'drizzle-orm'
import type { Tx } from '../db/client.ts'
import { expense, receipt } from '../db/expense-schema.ts'
import type { AccountingSettings } from '../reports/shapes.ts'

/**
 * Keeps the receipts of a report that is reviewed today for the period of the company, counted from the end of this
 * year. One that is kept for longer already stays so.
 */
export async function keepReceipts(
  tx: Tx,
  { companyId, country, retentionYears }: AccountingSettings,
  reportId: string,
): Promise<void> {
  const year = Number(todayIn(country, new Date()).slice(0, 4))
  const until = `${year + retentionYears}-12-31`
  const inReport = tx
    .select({ id: expense.receiptId })
    .from(expense)
    .where(and(eq(expense.companyId, companyId), eq(expense.reportId, reportId)))
  // Two reports can hold the same receipts. Locked in one order, their reviews never wait for each other.
  const held = await tx
    .select({ id: receipt.id })
    .from(receipt)
    .where(and(eq(receipt.companyId, companyId), inArray(receipt.id, inReport)))
    .orderBy(asc(receipt.id))
    .for('no key update')
  if (held.length === 0) return
  const ids = held.map(({ id }) => id)
  await tx
    .update(receipt)
    .set({ retainUntil: until })
    .where(
      and(
        eq(receipt.companyId, companyId),
        inArray(receipt.id, ids),
        or(isNull(receipt.retainUntil), lt(receipt.retainUntil, until)),
      ),
    )
}
