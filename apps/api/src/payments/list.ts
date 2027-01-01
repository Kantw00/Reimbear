import { and, asc, desc, eq, inArray, type SQL, sql } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { cursorTime, decodeCursor, encodeCursor } from '../business/cursor.ts'
import { bankAccount, type PaymentBatchRow, payment, paymentBatch, paymentItem } from '../db/accounting-schema.ts'
import type { Tx } from '../db/client.ts'
import { memberView, report } from '../db/expense-schema.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { isStopped } from '../people/bank-accounts.ts'
import type { Named } from '../people/service.ts'
import { isTransfer, type Way } from './plan.ts'

/** A batch as the accountants see it. */
export type ShownBatch = Pick<
  PaymentBatchRow,
  'id' | 'number' | 'state' | 'currency' | 'executeOn' | 'fileKind' | 'hasApostrophes' | 'cancelReason'
> & {
  /** Without a transfer, there is nothing to send to the bank. After the legal period, the file is erased. */
  hasFile: boolean
  /** Whether the account that pays its file was held or replaced since the batch was prepared. */
  companyAccountStopped: boolean
  total: number
  payments: ShownPayment[]
  createdBy: Named
  createdAt: string
  downloadedBy: Named | null
  firstDownloadedAt: string | null
  closedBy: Named | null
  closedAt: string | null
}

type ShownPayment = {
  person: Named
  amount: number
  byHand: boolean
  /** How this person is paid: by the file for the bank, from the list, or another way. Null without a payment. */
  way: Way | 'hand' | null
  /** Of the account that is paid, null when there is no transfer. */
  ibanEnd: string | null
  /** Whether that account was held or replaced since the batch was prepared. False once the batch is closed. */
  accountStopped: boolean
  reports: { id: string; number: number; amount: number }[]
}

/** The batches from the latest, one page at a time. */
export async function listBatches(
  deps: Deps,
  { companyId }: Member,
  { before, limit }: { before?: string; limit: number },
): Promise<{ batches: ShownBatch[]; next: string | null }> {
  const start = before === undefined ? undefined : decodeCursor(before)
  return withCompany(deps.db, companyId, async (tx) => {
    const { createdAt, id } = paymentBatch
    const rows = await tx
      .select({ id, position: cursorTime(createdAt) })
      .from(paymentBatch)
      .where(
        and(
          eq(paymentBatch.companyId, companyId),
          start && sql`(${createdAt}, ${id}) < (${start.at}::timestamptz, ${start.id}::uuid)`,
        ),
      )
      .orderBy(...FROM_THE_LATEST)
      // One more than the page tells whether another page follows.
      .limit(limit + 1)
    const page = rows.slice(0, limit)
    const last = page.at(-1)
    return {
      batches: await showBatches(
        tx,
        companyId,
        page.map((row) => row.id),
      ),
      next: last && rows.length > limit ? encodeCursor({ at: last.position, id: last.id }) : null,
    }
  })
}

const FROM_THE_LATEST: SQL[] = [desc(paymentBatch.createdAt), desc(paymentBatch.id)]

/** These batches with what each person gets, from the latest. */
export async function showBatches(tx: Tx, companyId: string, ids: readonly string[]): Promise<ShownBatch[]> {
  if (ids.length === 0) return []
  const { id, number, state, currency, executeOn, fileKind, hasApostrophes, cancelReason } = paymentBatch
  const { createdBy, createdAt, downloadedBy, firstDownloadedAt, closedBy, closedAt } = paymentBatch
  const batches = await tx
    .select({
      // Never the file, which can be large.
      shown: { id, number, state, currency, executeOn, fileKind, hasApostrophes, cancelReason },
      ...{ createdBy, createdAt, downloadedBy, firstDownloadedAt, closedBy, closedAt },
      isErased: sql<boolean>`octet_length(${paymentBatch.fileEncrypted}) = 0`,
      payer: { state: bankAccount.state, heldAt: bankAccount.heldAt },
    })
    .from(paymentBatch)
    // There is none when everybody is paid another way.
    .leftJoin(
      bankAccount,
      and(eq(bankAccount.companyId, paymentBatch.companyId), eq(bankAccount.id, paymentBatch.accountId)),
    )
    .where(and(eq(paymentBatch.companyId, companyId), inArray(id, [...ids])))
    .orderBy(...FROM_THE_LATEST)
  const named = await namesOf(tx, companyId)
  const payments = await paymentsOf(tx, companyId, ids, named)
  return batches.map((batch) => {
    const own = payments.get(batch.shown.id) ?? []
    const hasFile = own.some(isTransfer) && !batch.isErased
    return {
      ...batch.shown,
      hasFile,
      companyAccountStopped:
        hasFile && batch.shown.state === 'prepared' && batch.payer !== null && isStopped(batch.payer),
      total: own.reduce((sum, { amount }) => sum + amount, 0),
      payments: own,
      createdBy: named(batch.createdBy),
      createdAt: batch.createdAt.toISOString(),
      downloadedBy: batch.downloadedBy === null ? null : named(batch.downloadedBy),
      firstDownloadedAt: batch.firstDownloadedAt?.toISOString() ?? null,
      closedBy: batch.closedBy === null ? null : named(batch.closedBy),
      closedAt: batch.closedAt?.toISOString() ?? null,
    }
  })
}

/** The payments of these batches by batch, in the order of the names. */
async function paymentsOf(
  tx: Tx,
  companyId: string,
  batchIds: readonly string[],
  named: (userId: string) => Named,
): Promise<Map<string, ShownPayment[]>> {
  const rows = await tx
    .select({
      payment,
      batchState: paymentBatch.state,
      fileKind: paymentBatch.fileKind,
      account: { ibanEnd: bankAccount.ibanEnd, state: bankAccount.state, heldAt: bankAccount.heldAt },
      report: { id: report.id, number: report.number, amount: paymentItem.amount },
    })
    .from(payment)
    .innerJoin(paymentBatch, and(eq(paymentBatch.companyId, payment.companyId), eq(paymentBatch.id, payment.batchId)))
    .innerJoin(paymentItem, and(eq(paymentItem.companyId, payment.companyId), eq(paymentItem.paymentId, payment.id)))
    .innerJoin(report, and(eq(report.companyId, paymentItem.companyId), eq(report.id, paymentItem.reportId)))
    .leftJoin(bankAccount, and(eq(bankAccount.companyId, payment.companyId), eq(bankAccount.id, payment.accountId)))
    .where(and(eq(payment.companyId, companyId), inArray(payment.batchId, [...batchIds])))
    .orderBy(asc(report.number))
  const byBatch = new Map<string, ShownPayment[]>()
  for (const [first, ...others] of Map.groupBy(rows, (row) => row.payment.id).values()) {
    if (!first) continue
    const { batchId, personId, amount, byHand, inList } = first.payment
    const reports = [first, ...others].map((row) => row.report)
    const { batchState, fileKind, account } = first
    const way: Way = inList || fileKind === 'csv' ? 'list' : 'file'
    const shown = {
      ...{ person: named(personId), amount, byHand, ibanEnd: account?.ibanEnd ?? null },
      way: amount === 0 ? null : byHand ? ('hand' as const) : way,
      accountStopped:
        batchState === 'prepared' && isTransfer({ amount, byHand }) && account !== null && isStopped(account),
      reports,
    }
    byBatch.set(batchId, [...(byBatch.get(batchId) ?? []), shown])
  }
  for (const payments of byBatch.values()) payments.sort((a, b) => byName(a.person, b.person))
  return byBatch
}

/** Names the people of the company, those who left included. */
async function namesOf(tx: Tx, companyId: string): Promise<(userId: string) => Named> {
  const people = await tx
    .select({ userId: memberView.userId, name: memberView.name })
    .from(memberView)
    .where(eq(memberView.companyId, companyId))
  const names = new Map(people.map((person) => [person.userId, person]))
  return (userId) => {
    const person = names.get(userId)
    if (!person) throw new Error('A person of a batch was not found')
    return person
  }
}

export function byName(a: Named, b: Named): number {
  return a.name.localeCompare(b.name) || (a.userId < b.userId ? -1 : 1)
}
