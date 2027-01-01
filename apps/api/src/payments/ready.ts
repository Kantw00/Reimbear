import { randomUUID } from 'node:crypto'
import { todayIn } from '@reimbear/core'
import { and, desc, eq, inArray, isNotNull, isNull, notExists, type SQL, sql } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { type PaymentBatchRow, payment, paymentBatch, paymentItem } from '../db/accounting-schema.ts'
import type { Tx } from '../db/client.ts'
import { memberView, type ReportRow, report } from '../db/expense-schema.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import type { Named } from '../people/service.ts'
import { companyOf } from '../settings/starter.ts'
import { byName } from './list.ts'
import {
  type Account,
  amountOf,
  canUseFile,
  isOwedBack,
  NO_ACCOUNT,
  planPayments,
  readAccounts,
  type Way,
  writeFiles,
} from './plan.ts'

type ShownAccount = Pick<Account, 'state' | 'ibanEnd'>

/** Someone who is owed something, with all that a batch would pay them. */
export type ReadyPerson = Named & {
  /** A person who left is paid all the same. */
  active: boolean
  total: number
  account: ShownAccount
  /** How they are paid, unless another way. Null without an account in use, or when there is nothing to transfer. */
  way: Way | null
  /** Why neither a file nor a list can pay them. */
  problems: string[]
  reports: {
    id: string
    number: number
    title: string
    amount: number
    /** It is owed back: whoever pays this person has to take it into the batch. */
    locked: boolean
    /** The last cancelled batch that it was in after its file had been downloaded: the bank may have that file. */
    downloadedBatch: { number: number; downloadedAt: string; fileKind: PaymentBatchRow['fileKind'] } | null
  }[]
  /** The numbers of the reversals, and of the others that are owed back, that a batch cannot take yet. */
  reversalsNotExported: number[]
}

export type Ready = {
  currency: string
  companyAccount: ShownAccount
  /** Whether the company can give its bank a file. Without it, everybody is in a list. */
  hasBankFile: boolean
  /** What stands in the way of every payment. */
  problems: string[]
  people: ReadyPerson[]
}

/** The exported reports that no batch holds, by person, with all that would stand in the way of paying them. */
export async function readyPayments(deps: Deps, { companyId }: Member): Promise<Ready> {
  return withCompany(deps.db, companyId, async (tx) => {
    const { timeZone, country, currency } = await companyOf(tx, companyId)
    const reports = await unpaidReports(tx, companyId)
    const owners = [...new Set(reports.map(({ ownerId }) => ownerId))]
    const accounts = await readAccounts(tx, deps, companyId, owners)
    const planned = planPayments(reports, accounts)
    const payer = { country, account: accounts.get(null) ?? NO_ACCOUNT }
    // The files are written to learn what they refuse, and are thrown away.
    const now = new Date()
    const header = { id: randomUUID(), createdAt: now, executeOn: todayIn(timeZone, now), currency }
    const { problems, ways } = writeFiles(header, payer, planned)

    const people = await peopleOf(tx, companyId, owners)
    const waiting = await reversalsNotExported(tx, companyId, owners)
    const downloaded = await downloadedBatches(
      tx,
      companyId,
      reports.map(({ id }) => id),
    )
    return {
      currency,
      companyAccount: shownAccount(payer.account),
      hasBankFile: canUseFile(payer, currency),
      problems: problems.filter(({ userId }) => userId === null).map(({ code }) => code),
      people: planned
        .map(({ id, personId, amount, account, reports: own }) => {
          const person = people.get(personId)
          if (!person) throw new Error('The owner of a report was not found')
          return {
            ...person,
            total: amount,
            account: shownAccount(account),
            way: ways.get(id) ?? null,
            problems: problems.filter(({ userId }) => userId === personId).map(({ code }) => code),
            reports: own.map((row) => ({
              id: row.id,
              number: row.number,
              title: row.title,
              amount: amountOf(row),
              locked: isOwedBack(row),
              downloadedBatch: downloaded.get(row.id) ?? null,
            })),
            reversalsNotExported: waiting.get(personId) ?? [],
          }
        })
        .sort(byName),
    }
  })
}

const shownAccount = ({ state, ibanEnd }: Account): ShownAccount => ({ state, ibanEnd })

/** The exported reports that are in no batch, or only in cancelled ones. */
export function unpaidReports(tx: Tx, companyId: string, condition?: SQL): Promise<ReportRow[]> {
  const held = tx
    .select({ id: paymentItem.id })
    .from(paymentItem)
    .where(
      and(eq(paymentItem.companyId, companyId), eq(paymentItem.reportId, report.id), isNull(paymentItem.releasedAt)),
    )
  return tx
    .select()
    .from(report)
    .where(and(eq(report.companyId, companyId), eq(report.state, 'exported'), notExists(held), condition))
    .orderBy(report.number)
}

async function peopleOf(tx: Tx, companyId: string, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, never>()
  const rows = await tx
    .select({ userId: memberView.userId, name: memberView.name, active: memberView.active })
    .from(memberView)
    .where(and(eq(memberView.companyId, companyId), inArray(memberView.userId, [...ids])))
  return new Map(rows.map((row) => [row.userId, row]))
}

async function reversalsNotExported(tx: Tx, companyId: string, owners: readonly string[]) {
  const numbers = new Map<string, number[]>()
  if (owners.length === 0) return numbers
  const rows = await tx
    .select({ ownerId: report.ownerId, number: report.number, reversesId: report.reversesId, total: report.total })
    .from(report)
    .where(and(eq(report.companyId, companyId), eq(report.state, 'reviewed'), inArray(report.ownerId, [...owners])))
    .orderBy(report.number)
  for (const { ownerId, number } of rows.filter(isOwedBack))
    numbers.set(ownerId, [...(numbers.get(ownerId) ?? []), number])
  return numbers
}

/** The last batch that released each of these reports, among those whose file had been downloaded. */
async function downloadedBatches(tx: Tx, companyId: string, reportIds: readonly string[]) {
  if (reportIds.length === 0) return new Map<string, never>()
  const rows = await tx
    .selectDistinctOn([paymentItem.reportId], {
      reportId: paymentItem.reportId,
      number: paymentBatch.number,
      fileKind: paymentBatch.fileKind,
      // It is never null here, and the condition below says so.
      downloadedAt: sql<Date>`${paymentBatch.firstDownloadedAt}`.mapWith(paymentBatch.firstDownloadedAt),
    })
    .from(paymentItem)
    .innerJoin(payment, and(eq(payment.companyId, paymentItem.companyId), eq(payment.id, paymentItem.paymentId)))
    .innerJoin(paymentBatch, and(eq(paymentBatch.companyId, payment.companyId), eq(paymentBatch.id, payment.batchId)))
    .where(
      and(
        eq(paymentItem.companyId, companyId),
        inArray(paymentItem.reportId, [...reportIds]),
        isNotNull(paymentItem.releasedAt),
        isNotNull(paymentBatch.firstDownloadedAt),
      ),
    )
    .orderBy(paymentItem.reportId, desc(paymentBatch.number))
  return new Map(
    rows.map(({ reportId, number, downloadedAt, fileKind }) => [
      reportId,
      { number, downloadedAt: downloadedAt.toISOString(), fileKind },
    ]),
  )
}
