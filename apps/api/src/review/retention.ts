import { todayIn } from '@reimbear/core'
import { and, asc, eq, inArray, isNull, lt, or } from 'drizzle-orm'
import type { Tx } from '../db/client.ts'
import { expense, receipt } from '../db/expense-schema.ts'
import type { AccountingSettings } from '../reports/shapes.ts'

/**
 * The last day on which a receipt is kept that is sent or reviewed now: the period of the company, counted from the end
 * of this year. Null without a period: the receipt gets its day when the company enters one.
 */
export function keptUntil(
  { timeZone, retentionYears }: Pick<AccountingSettings, 'timeZone' | 'retentionYears'>,
  now: Date,
): string | null {
  return retentionYears === null ? null : `${Number(todayIn(timeZone, now).slice(0, 4)) + retentionYears}-12-31`
}

/**
 * Keeps the receipts of a report that is reviewed today for the period of the company, counted from the end of this
 * year. One that is kept for longer already stays so. `settings` are those of `heldAccountingOf`.
 */
export async function keepReceipts(tx: Tx, settings: AccountingSettings, reportId: string): Promise<void> {
  const { companyId } = settings
  const until = keptUntil(settings, new Date())
  if (until === null) return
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
