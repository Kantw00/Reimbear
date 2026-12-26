import { pipeline, type Readable } from 'node:stream'
import { and, desc, eq, exists, ne, sql } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { notFound } from '../business/ids.ts'
import type { Tx } from '../db/client.ts'
import {
  approval,
  expense,
  type ReceiptRow,
  type ReportRow,
  receipt,
  receiptPage,
  report,
  reportSubmission,
} from '../db/expense-schema.ts'
import type { Deps } from '../deps.ts'
import { decryptStream } from '../files/cipher.ts'
import { viewOf } from '../reports/access.ts'

export type ReceiptPageRow = typeof receiptPage.$inferSelect

/** The pages of a receipt that can be seen, in order. Their files open with the key of the company. */
export async function receiptPages(tx: Tx, receiptId: string): Promise<ReceiptPageRow[]> {
  return await tx.select().from(receiptPage).where(eq(receiptPage.receiptId, receiptId)).orderBy(receiptPage.page)
}

/**
 * Whether a member may see a receipt of their company: their own, one of a report that they may read, or one of the
 * earlier round of a report that they may read as it was sent.
 */
export async function canSeeReceipt(tx: Tx, deps: Deps, member: Member, receiptId: string): Promise<boolean> {
  return (await findVisible(tx, deps, member, receiptId)) !== undefined
}

/** The receipt, for whoever may see it. For anyone else it does not exist. */
export async function visibleReceipt(tx: Tx, deps: Deps, member: Member, receiptId: string): Promise<ReceiptRow> {
  const found = await findVisible(tx, deps, member, receiptId)
  if (!found) throw notFound()
  return found
}

async function findVisible(tx: Tx, deps: Deps, member: Member, receiptId: string): Promise<ReceiptRow | undefined> {
  const [found] = await tx
    .select()
    .from(receipt)
    .where(and(eq(receipt.companyId, member.companyId), eq(receipt.id, receiptId)))
  if (!found || found.ownerId === member.userId) return found
  for (const each of await reportsWith(tx, found)) {
    if ((await viewOf(tx, deps, member, each))?.as === 'now') return found
  }
  for (const { row, round } of await roundsWith(tx, found, member.userId)) {
    const view = await viewOf(tx, deps, member, row)
    if (view?.as === 'sent' && view.round === round) return found
  }
  return undefined
}

/** The reports that hold this receipt now, and that someone else than their owner can read as they are. */
async function reportsWith(tx: Tx, { companyId, id, ownerId }: ReceiptRow): Promise<ReportRow[]> {
  const held = tx
    .select({ one: sql`1` })
    .from(expense)
    .where(and(eq(expense.companyId, companyId), eq(expense.reportId, report.id), eq(expense.receiptId, id)))
  return await tx
    .select()
    .from(report)
    .where(and(eq(report.companyId, companyId), eq(report.ownerId, ownerId), ne(report.state, 'draft'), exists(held)))
    .orderBy(desc(report.createdAt))
}

/** The rounds that were sent with this receipt and on which this person decided. */
async function roundsWith(
  tx: Tx,
  { companyId, id, ownerId }: ReceiptRow,
  userId: string,
): Promise<{ row: ReportRow; round: number }[]> {
  return await tx
    .selectDistinct({ row: report, round: reportSubmission.round })
    .from(approval)
    .innerJoin(report, and(eq(report.companyId, approval.companyId), eq(report.id, approval.reportId)))
    .innerJoin(
      reportSubmission,
      and(
        eq(reportSubmission.companyId, approval.companyId),
        eq(reportSubmission.reportId, approval.reportId),
        eq(reportSubmission.round, approval.round),
      ),
    )
    .where(
      and(
        eq(approval.companyId, companyId),
        eq(approval.actorId, userId),
        eq(report.ownerId, ownerId),
        // Where `sentContent` puts it. Any other text of the report can be typed.
        sql`jsonb_path_exists(${reportSubmission.content}, '$.expenses[*].row.receiptId ? (@ == $id)', ${JSON.stringify({ id })}::jsonb)`,
      ),
    )
}

/**
 * Opens a stored file with the key of its company. What comes out is whole only if the stream ends without an error.
 * Whoever stops reading it closes the file too.
 */
export async function openStored(deps: Deps, key: Buffer, objectKey: string): Promise<Readable> {
  // Its reader is told of a failure by the stream itself.
  return pipeline(await deps.files.get(objectKey), decryptStream(key, objectKey), () => {})
}
