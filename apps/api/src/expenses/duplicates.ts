import type { CheckedExpense } from '@reimbear/core'
import { and, eq, inArray, isNull, ne, notExists, type SQL, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { Tx } from '../db/client.ts'
import { expense, mileageTrip, receipt } from '../db/expense-schema.ts'
import type { FullExpense } from '../reports/shapes.ts'

/** An expense that another one may repeat. `wasSent`: someone else than its owner has seen it. */
export type OtherExpense = CheckedExpense & { reportId: string | null; wasSent: boolean }

/** The SHA-256 of the files of these receipts, by the id of the receipt. */
export async function hashesOf(tx: Tx, companyId: string, expenses: readonly FullExpense[]) {
  const ids = expenses.map(({ row }) => row.receiptId).filter((id) => id !== null)
  if (ids.length === 0) return new Map<string, string>()
  const rows = await tx
    .select({ id: receipt.id, sha256: receipt.sha256 })
    .from(receipt)
    .where(and(eq(receipt.companyId, companyId), inArray(receipt.id, ids)))
  return new Map(rows.map(({ id, sha256 }) => [id, sha256.toString('hex')]))
}

/**
 * Makes the other submissions of these files in the company wait until the transaction ends, so that of two who send
 * the same receipt at the same moment, the second one sees the first. Call it before the duplicates are looked for.
 */
export async function lockFiles(tx: Tx, companyId: string, expenses: readonly FullExpense[]): Promise<void> {
  const hashes = new Set((await hashesOf(tx, companyId, expenses)).values())
  if (hashes.size === 0) return
  // Always in the same order, so that two transactions never wait for each other.
  const locks = JSON.stringify([...hashes].sort().map((hash) => `reimbear.file:${companyId}:${hash}`))
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(name, 0)) from jsonb_array_elements_text(${locks}::jsonb) as name`,
  )
}

/**
 * The expenses of the company that these may repeat: those with the same file, and those of the same person with the
 * same day and amount. A reversal, what it took back and what its owner withdrew are left out: none is paid.
 */
export async function possibleDuplicates(
  tx: Tx,
  companyId: string,
  expenses: readonly FullExpense[],
  hashes: ReadonlyMap<string, string>,
): Promise<OtherExpense[]> {
  const files = [...new Set(hashes.values())].map((hash) => Buffer.from(hash, 'hex'))
  const sameFile = files.length === 0 ? [] : await others(tx, companyId, inArray(receipt.sha256, files))
  const purchases = expenses
    .filter(({ row }) => row.spentOn !== null && row.amount !== null)
    .map(({ row }) => sql`(${row.spentOn}::date, ${row.amount}::bigint, ${row.ownerId}::uuid)`)
  const samePurchase =
    purchases.length === 0
      ? []
      : await others(
          tx,
          companyId,
          sql`(${expense.spentOn}, ${expense.amount}, ${expense.ownerId}) in (${sql.join(purchases, sql`, `)})`,
        )
  // One that both queries find is one duplicate.
  return [...new Map([...sameFile, ...samePurchase].map((other) => [other.id, other])).values()]
}

async function others(tx: Tx, companyId: string, isAlike: SQL): Promise<OtherExpense[]> {
  const reversal = alias(expense, 'reversal')
  const rows = await tx
    .select({ row: expense, trip: mileageTrip, sha256: receipt.sha256 })
    .from(expense)
    .leftJoin(receipt, and(eq(receipt.companyId, expense.companyId), eq(receipt.id, expense.receiptId)))
    .leftJoin(mileageTrip, and(eq(mileageTrip.companyId, expense.companyId), eq(mileageTrip.expenseId, expense.id)))
    .where(
      and(
        eq(expense.companyId, companyId),
        isAlike,
        ne(expense.kind, 'reversal'),
        isNull(expense.withdrawnAt),
        notExists(
          tx
            .select({ id: reversal.id })
            .from(reversal)
            .where(and(eq(reversal.companyId, expense.companyId), eq(reversal.reversesId, expense.id))),
        ),
      ),
    )
    .orderBy(expense.createdAt, expense.id)
  return rows.map(({ row, trip, sha256 }) => ({
    ...checkedOf({ row, trip }, sha256?.toString('hex') ?? null),
    reportId: row.reportId,
    wasSent: row.lockedAt !== null,
  }))
}

/** An expense as the rules look at it. What a draft lacks is given a value that breaks no rule. */
export function checkedOf(
  { row, trip }: Pick<FullExpense, 'row' | 'trip'>,
  receiptHash: string | null,
): CheckedExpense {
  return {
    id: row.id,
    personId: row.ownerId,
    category: row.categoryId ?? '',
    date: row.spentOn ?? '',
    // Two trips of a day that cost the same are the same trip only when they go the same way.
    merchant: trip ? `${trip.fromPlace} ${trip.toPlace}` : (row.merchant ?? ''),
    amount: row.amount ?? 0,
    currency: row.currency ?? '',
    companyAmount: row.companyAmount ?? 0,
    hasReceipt: row.receiptId !== null,
    receiptHash,
  }
}
