import { and, desc, eq, inArray } from 'drizzle-orm'
import { type ReadingRow, reading } from '../db/accounting-schema.ts'
import type { Tx } from '../db/client.ts'
import { type ReceiptRow, receipt } from '../db/expense-schema.ts'

/** A receipt beside the expenses of a list: what the list says of it, without its pages. */
export type ListedReceipt = {
  id: string
  receivedAt: string
  preview: { state: ReceiptRow['previewState'] }
  /** The last one, whatever became of it. */
  reading: Pick<ReadingRow, 'state' | 'reason' | 'fields'> | null
}

/** The receipts of these ids, which the caller has found to be of the person who asks. */
export async function listedReceipts(tx: Tx, companyId: string, ids: readonly string[]): Promise<ListedReceipt[]> {
  if (ids.length === 0) return []
  const rows = await tx
    .select({ id: receipt.id, receivedAt: receipt.receivedAt, state: receipt.previewState })
    .from(receipt)
    .where(and(eq(receipt.companyId, companyId), inArray(receipt.id, [...ids])))
  const readings = await tx
    .selectDistinctOn([reading.receiptId], {
      receiptId: reading.receiptId,
      last: { state: reading.state, reason: reading.reason, fields: reading.fields },
    })
    .from(reading)
    .where(and(eq(reading.companyId, companyId), inArray(reading.receiptId, [...ids])))
    .orderBy(reading.receiptId, desc(reading.createdAt), desc(reading.id))
  const lastOf = new Map(readings.map(({ receiptId, last }) => [receiptId, last]))
  return rows.map(({ id, receivedAt, state }) => ({
    id,
    receivedAt: receivedAt.toISOString(),
    preview: { state },
    reading: lastOf.get(id) ?? null,
  }))
}
