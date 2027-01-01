import { createHash } from 'node:crypto'
import { can, todayIn } from '@reimbear/core'
import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import { canonicalJson } from '../audit/canonical-json.ts'
import type { Member } from '../auth/guard.ts'
import { stillAllowed } from '../auth/still-allowed.ts'
import { type Created, createOnce, notFound } from '../business/ids.ts'
import { companyKey } from '../crypto/secrets.ts'
import { bankAccount, type PaymentBatchRow, payment, paymentBatch, paymentItem } from '../db/accounting-schema.ts'
import type { Tx } from '../db/client.ts'
import { nextNumber } from '../db/counters.ts'
import { type ReportRow, report } from '../db/expense-schema.ts'
import { lockReports } from '../db/locks.ts'
import { colleaguesOf } from '../db/people.ts'
import { canonicalUuid } from '../db/uuid.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { openBytes, sealBytes } from '../files/cipher.ts'
import { VALUE_MAX_LENGTH } from '../jobs/render.ts'
import { notify } from '../notices/notify.ts'
import { isStopped } from '../people/bank-accounts.ts'
import { addDays } from '../rates/rates.ts'
import { moveReport } from '../reports/engine.ts'
import { companyOf } from '../settings/starter.ts'
import { bundle } from './bundle.ts'
import { type ShownBatch, showBatches } from './list.ts'
import {
  amountOf,
  holdAccounts,
  isOwedBack,
  isTransfer,
  NO_ACCOUNT,
  numbersOf,
  type PlannedPayment,
  payerProblem,
  planPayments,
  type WrittenBatch,
  writeFiles,
} from './plan.ts'
import { unpaidReports } from './ready.ts'

const MAX_REPORTS = 1_000
const MAX_DAYS_AHEAD = 60

const FILE_TYPES: Readonly<Record<PaymentBatchRow['fileKind'], { extension: string; type: string }>> = {
  'pain.001': { extension: 'xml', type: 'application/xml' },
  csv: { extension: 'csv', type: 'text/csv; charset=utf-8' },
  'pain.001+csv': { extension: 'zip', type: 'application/zip' },
}

type BatchRequest = {
  id: string
  /** The day the bank is asked to pay, written YYYY-MM-DD. */
  executeOn: string
  reportIds: readonly string[]
  /** Those who are paid another way: they are in the batch, and not in its file. */
  byHand: readonly string[]
}

/**
 * Prepares the payment of exported reports, once: the batch with its file in one transaction, or nothing. The same
 * request sent again gets the number of the first.
 */
export async function createBatch(
  deps: Deps,
  member: Member,
  input: BatchRequest,
): Promise<{ created: Created; number: number }> {
  const { companyId, userId } = member
  const { executeOn } = input
  const id = canonicalUuid(input.id, 'The batch id')
  // In one order, so that the same batch makes the same request.
  const reportIds = distinctIds(input.reportIds, 'The report id')
  const byHand = distinctIds(input.byHand, 'The id of a person')
  const content = canonicalJson({ executeOn, reportIds, byHand })
  const bodySha256 = createHash('sha256').update(content, 'utf8').digest()

  const result = await withCompany(deps.db, companyId, async (tx) => {
    const created = await createOnce(tx, { table: paymentBatch, id, ownerId: userId, bodySha256 }, (tx) =>
      writeBatch(tx, deps, member, { id, executeOn, reportIds, byHand }, bodySha256),
    )
    const [batch] = await tx.select({ number: paymentBatch.number }).from(paymentBatch).where(ofBatch(companyId, id))
    if (!batch) throw new Error('The batch was not written')
    return { created, number: batch.number }
  })
  deps.outbox.dispatchSoon()
  return result
}

function distinctIds(ids: readonly string[], what: string): string[] {
  const sorted = ids.map((id) => canonicalUuid(id, what)).sort()
  if (new Set(sorted).size !== sorted.length) throw new ApiError(400, 'INVALID_REQUEST')
  return sorted
}

async function writeBatch(
  tx: Tx,
  deps: Deps,
  member: Member,
  { id, executeOn, reportIds, byHand }: BatchRequest,
  bodySha256: Buffer,
): Promise<void> {
  const { companyId, userId } = member
  if (reportIds.length > MAX_REPORTS) throw new ApiError(422, 'TOO_MANY')
  const { timeZone, country, currency } = await companyOf(tx, companyId)
  const now = new Date()
  const today = todayIn(timeZone, now)
  if (executeOn < today || executeOn > addDays(today, MAX_DAYS_AHEAD)) throw new ApiError(400, 'INVALID_REQUEST')

  const reports = await lockReports(tx, reportIds)
  await stillAllowed(tx, member, 'payment.prepare')
  requireExported(reports, reportIds, userId)
  const unpaid = await unpaidReports(tx, companyId, inArray(report.id, [...reportIds]))
  if (unpaid.length < reports.length) throw new ApiError(409, 'ALREADY_IN_A_BATCH')
  const owners = [...new Set(reports.map(({ ownerId }) => ownerId))]
  if (byHand.some((personId) => !owners.includes(personId))) throw new ApiError(422, 'UNKNOWN_PERSON')
  await requireReversals(tx, companyId, owners, reportIds)

  const accounts = await holdAccounts(tx, deps, companyId, owners)
  const account = accounts.get(null) ?? NO_ACCOUNT
  const payments = planPayments(reports, accounts, new Set(byHand))
  // Nothing leaves an account of the company when everybody is paid another way.
  if (account.details === null && payments.some(isTransfer)) throw new ApiError(422, payerProblem(account))
  const written = writeFiles({ id, createdAt: now, executeOn, currency }, { country, account }, payments)
  const { kind, ways, problems } = written
  if (problems.length > 0) throw new ApiError(422, 'BATCH_REFUSED', { problems })

  const number = await nextNumber(tx, companyId, 'batch')
  const key = await companyKey(tx, deps.config.secretKey, companyId)
  const file = await fileOf(written, number, now)
  const bytes = file ?? Buffer.alloc(0)
  const fileSha256 = createHash('sha256').update(bytes).digest()
  await tx.insert(paymentBatch).values({
    id,
    companyId,
    number,
    currency,
    executeOn,
    accountId: account.details?.id ?? null,
    fileKind: kind,
    hasApostrophes: written.hasApostrophes,
    fileEncrypted: sealBytes(key, bytes, contextOf(id)),
    fileSha256,
    bodySha256,
    createdBy: userId,
  })
  const inList = (paymentId: string) => kind === 'pain.001+csv' && ways.get(paymentId) === 'list'
  await insertPayments(tx, companyId, id, payments, inList)
  await deps.audit.recordEvent(tx, {
    companyId,
    actorId: userId,
    action: 'payment-batch.prepared',
    targetId: id,
    data: {
      number,
      reports: reports.length,
      payments: payments.length,
      byHand: byHand.length,
      total: payments.reduce((sum, { amount }) => sum + amount, 0),
      fileSha256: file && fileSha256.toString('hex'),
    },
  })
  // The log was one more thing to wait for.
  await stillAllowed(tx, member, 'payment.prepare')
}

/** What is downloaded: the file for the bank, the list, or both in one. Null when nobody is in either. */
async function fileOf({ file, list }: WrittenBatch, number: number, at: Date): Promise<Buffer | null> {
  if (file === null || list === null) return file ?? list
  const both = [
    { name: nameOf('pain.001', number), content: file },
    { name: nameOf('csv', number), content: list },
  ]
  return bundle(both, at)
}

const nameOf = (kind: PaymentBatchRow['fileKind'], number: number) => `payments-${number}.${FILE_TYPES[kind].extension}`

function requireExported(reports: readonly ReportRow[], asked: readonly string[], userId: string): void {
  // A draft is known to its owner alone.
  const known = reports.filter(({ state, ownerId }) => state !== 'draft' || ownerId === userId)
  if (known.length < asked.length) throw new ApiError(422, 'UNKNOWN_REPORT')
  if (known.some(({ state }) => state === 'reimbursed')) throw new ApiError(409, 'ALREADY_IN_A_BATCH')
  if (known.some(({ state }) => state !== 'exported')) throw new ApiError(422, 'NOT_EXPORTED')
}

/** What a person owes back is taken from what they get, and is not forgotten by leaving it out. */
async function requireReversals(
  tx: Tx,
  companyId: string,
  owners: readonly string[],
  reportIds: readonly string[],
): Promise<void> {
  const unpaid = await unpaidReports(tx, companyId, inArray(report.ownerId, [...owners]))
  const leftOut = unpaid.filter((row) => isOwedBack(row) && !reportIds.includes(row.id)).map(({ number }) => number)
  if (leftOut.length > 0) throw new ApiError(422, 'REVERSAL_LEFT_OUT', { numbers: leftOut })
}

async function insertPayments(
  tx: Tx,
  companyId: string,
  batchId: string,
  payments: readonly PlannedPayment[],
  isInList: (paymentId: string) => boolean,
): Promise<void> {
  await tx.insert(payment).values(
    payments.map(({ id, personId, amount, byHand, account }) => ({
      ...{ id, companyId, batchId, personId, amount, byHand, inList: isInList(id) },
      // Nothing goes anywhere when the reports and the reversals come to zero.
      accountId: amount > 0 ? (account.details?.id ?? null) : null,
    })),
  )
  const items = payments.flatMap(({ id: paymentId, personId, reports }) =>
    reports.map((row) => ({ companyId, paymentId, personId, reportId: row.id, amount: amountOf(row) })),
  )
  const inserted = await tx
    .insert(paymentItem)
    .values(items)
    .onConflictDoNothing({
      target: [paymentItem.companyId, paymentItem.reportId],
      where: isNull(paymentItem.releasedAt),
    })
    .returning({ id: paymentItem.id })
  if (inserted.length < items.length) throw new ApiError(409, 'ALREADY_IN_A_BATCH')
}

const contextOf = (batchId: string) => `payment_batch:${batchId}`

const ofBatch = (companyId: string, id: string) => and(eq(paymentBatch.companyId, companyId), eq(paymentBatch.id, id))

/**
 * Makes the other transactions that would change a batch wait, once its reports are locked, and returns it as it is
 * now. The right to pay is read after that, because it can have been taken away meanwhile.
 */
async function lockBatch(
  tx: Tx,
  member: Member,
  id: string,
): Promise<{ batch: PaymentBatchRow; reports: ReportRow[] }> {
  const { companyId } = member
  // Which reports a batch has never changes, so they can be read before they are locked.
  const items = await tx
    .select({ reportId: paymentItem.reportId })
    .from(paymentItem)
    .innerJoin(payment, and(eq(payment.companyId, paymentItem.companyId), eq(payment.id, paymentItem.paymentId)))
    .where(and(eq(paymentItem.companyId, companyId), eq(payment.batchId, id)))
  const reports = await lockReports(
    tx,
    items.map(({ reportId }) => reportId),
  )
  const batch = await lockBatchAlone(tx, member, id)
  return { batch, reports }
}

async function lockBatchAlone(tx: Tx, member: Member, id: string): Promise<PaymentBatchRow> {
  const [batch] = await tx.select().from(paymentBatch).where(ofBatch(member.companyId, id)).for('no key update')
  await stillAllowed(tx, member, 'payment.prepare')
  if (!batch) throw notFound()
  return batch
}

/**
 * Refuses to go on with a batch whose file never left, once an account of that file was held or replaced: a new batch
 * would not use it. After the first download the bank may have paid, so this stops nothing any more. The accounts stay
 * as they are until the transaction ends.
 */
async function requireAccountsInUse(tx: Tx, companyId: string, batch: PaymentBatchRow): Promise<void> {
  if (batch.state !== 'prepared' || batch.firstDownloadedAt !== null) return
  const payees = await tx
    .select({ accountId: payment.accountId })
    .from(payment)
    .where(
      and(
        eq(payment.companyId, companyId),
        eq(payment.batchId, batch.id),
        eq(payment.byHand, false),
        isNotNull(payment.accountId),
      ),
    )
  if (payees.length === 0) return
  const ids = [batch, ...payees].flatMap(({ accountId }) => accountId ?? [])
  const accounts = await tx
    .select({ state: bankAccount.state, heldAt: bankAccount.heldAt })
    .from(bankAccount)
    .where(and(eq(bankAccount.companyId, companyId), inArray(bankAccount.id, ids)))
    .orderBy(bankAccount.id)
    .for('share')
  if (accounts.some(isStopped)) throw new ApiError(409, 'ACCOUNT_STOPPED')
}

export type BatchFile = { name: string; type: string; content: Buffer; sha256: string }

/**
 * Opens the file of a batch, as it was written, and keeps who took it first: from then on, the bank may have it. A
 * batch without a transfer has none.
 */
export async function batchFile(deps: Deps, member: Member, batchId: string): Promise<BatchFile> {
  const { companyId, userId: actorId } = member
  const id = canonicalUuid(batchId, 'The batch id')
  return withCompany(deps.db, companyId, async (tx) => {
    const batch = await lockBatchAlone(tx, member, id)
    // It must not reach the bank any more, whoever took it before.
    if (batch.state === 'cancelled') throw new ApiError(409, 'BATCH_CLOSED')
    // It was erased with its reports, after the legal period.
    if (batch.fileEncrypted.length === 0) throw notFound()
    const key = await companyKey(tx, deps.config.secretKey, companyId)
    const content = openBytes(key, batch.fileEncrypted, contextOf(id))
    if (content.length === 0) throw notFound()
    await requireAccountsInUse(tx, companyId, batch)
    if (batch.firstDownloadedAt === null) {
      await tx
        .update(paymentBatch)
        .set({ firstDownloadedAt: sql`now()`, downloadedBy: actorId })
        .where(ofBatch(companyId, id))
    }
    const { number, fileKind } = batch
    const sha256 = batch.fileSha256.toString('hex')
    const data = { number, fileSha256: sha256 }
    await deps.audit.recordEvent(tx, { companyId, actorId, action: 'payment-batch.downloaded', targetId: id, data })
    // The log was one more thing to wait for.
    await stillAllowed(tx, member, 'payment.prepare')
    return { name: nameOf(fileKind, number), type: FILE_TYPES[fileKind].type, content, sha256 }
  })
}

/** Closes a batch that the bank has paid. Its reports are reimbursed, and each owner is told once what they get. */
export async function markReimbursed(deps: Deps, member: Member, batchId: string): Promise<ShownBatch> {
  const { companyId, userId: actorId } = member
  const id = canonicalUuid(batchId, 'The batch id')
  const shown = await withCompany(deps.db, companyId, async (tx) => {
    const { batch, reports } = await lockBatch(tx, member, id)
    if (batch.state !== 'prepared') throw new ApiError(409, 'BATCH_CLOSED')
    await requireAccountsInUse(tx, companyId, batch)
    await tx
      .update(paymentBatch)
      .set({ state: 'reimbursed', closedBy: actorId, closedAt: sql`now()` })
      .where(ofBatch(companyId, id))
    const answer = await showBatch(tx, companyId, id)
    await tellPayees(tx, deps, member, answer, reports)
    // Each move reads the right again once the log is free.
    for (const { id: reportId } of reports) {
      await moveReport(tx, deps, { companyId, reportId, action: 'reimburse', by: { as: 'payer', userId: actorId } })
    }
    const data = { number: batch.number, reports: reports.length }
    await deps.audit.recordEvent(tx, { companyId, actorId, action: 'payment-batch.reimbursed', targetId: id, data })
    return answer
  })
  deps.outbox.dispatchSoon()
  return shown
}

/**
 * Tells each person of a batch about their payment. The amounts are those of the payments: what a single report says is
 * not what arrives when another one is taken from it.
 */
async function tellPayees(
  tx: Tx,
  deps: Deps,
  { companyId, userId: actorId }: Member,
  { payments, currency }: ShownBatch,
  reports: readonly ReportRow[],
): Promise<void> {
  for (const { person, amount, reports: paid } of payments) {
    const single = paid.length === 1 ? reports.find(({ id }) => id === paid[0]?.id) : undefined
    const about = single
      ? { reportId: single.id, data: { single: String(single.single) } }
      : { data: { numbers: numbersOf(paid, VALUE_MAX_LENGTH) } }
    const data = { ...about.data, amount: String(amount), currency }
    await notify(tx, deps, { companyId, kind: 'report-reimbursed', to: [person.userId], actorId, ...about, data })
  }
}

/**
 * Cancels a batch, so that its reports can be paid again. Once its file was downloaded, someone has to say that it was
 * not sent and why, and the others who look after the payments are told: the bank would not recognise the next file as
 * the same payment.
 */
export async function cancelBatch(
  deps: Deps,
  member: Member,
  batchId: string,
  { notSent = false, reason }: { notSent?: boolean; reason?: string },
): Promise<ShownBatch> {
  const { companyId, userId: actorId } = member
  const id = canonicalUuid(batchId, 'The batch id')
  const shown = await withCompany(deps.db, companyId, async (tx) => {
    const { batch } = await lockBatch(tx, member, id)
    if (batch.state !== 'prepared') throw new ApiError(409, 'BATCH_CLOSED')
    const downloaded = batch.firstDownloadedAt !== null
    if (downloaded && !(notSent && reason !== undefined)) throw new ApiError(409, 'FILE_WAS_DOWNLOADED')

    const closed = { closedBy: actorId, closedAt: sql`now()` }
    await tx
      .update(paymentBatch)
      .set({ state: 'cancelled', ...closed, cancelReason: reason ?? null, notExecutedConfirmed: notSent })
      .where(ofBatch(companyId, id))
    const payments = tx
      .select({ id: payment.id })
      .from(payment)
      .where(and(eq(payment.companyId, companyId), eq(payment.batchId, id)))
    await tx
      .update(paymentItem)
      .set({ releasedAt: sql`now()` })
      .where(and(eq(paymentItem.companyId, companyId), inArray(paymentItem.paymentId, payments)))
    const answer = await showBatch(tx, companyId, id)
    const { number } = batch
    if (downloaded) {
      const to = await payersAndAdministrators(tx)
      const about = { batchId: id, number: String(number) }
      await notify(tx, deps, { companyId, kind: 'batch-cancelled', to, actorId, data: about })
    }
    const data = { number, downloaded }
    await deps.audit.recordEvent(tx, { companyId, actorId, action: 'payment-batch.cancelled', targetId: id, data })
    // The log was one more thing to wait for.
    await stillAllowed(tx, member, 'payment.prepare')
    return answer
  })
  deps.outbox.dispatchSoon()
  return shown
}

async function payersAndAdministrators(tx: Tx): Promise<string[]> {
  const people = await colleaguesOf(tx)
  return people
    .filter(({ active, roles }) => active && (can(roles, 'payment.prepare') || can(roles, 'settings.manage')))
    .map(({ userId }) => userId)
}

async function showBatch(tx: Tx, companyId: string, id: string): Promise<ShownBatch> {
  const [shown] = await showBatches(tx, companyId, [id])
  if (!shown) throw new Error('The batch was not found')
  return shown
}
