import { and, eq, inArray, isNull, ne, notExists, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { Tx } from '../db/client.ts'
import { expense, expenseLine, type ReportRow, report, reportSubmission } from '../db/expense-schema.ts'
import { heldAccountingOf } from '../settings/service.ts'

// While a company keeps its taxes as printed, the server writes the line of a purchase at home: all of it cost, at 0%.
// Once the company has rates, that line would read as "No tax", which nobody said. So it goes from what its owner still
// has to send, and the owner is asked for the rate.

/** Purchases that are with their owner. Without a country, one counts as at home. */
const unsentAtHome = (tx: Tx, companyId: string, home: string) => {
  const drafts = tx
    .select({ id: report.id })
    .from(report)
    .where(and(eq(report.companyId, companyId), eq(report.state, 'draft')))
  return and(
    eq(expense.companyId, companyId),
    eq(expense.kind, 'purchase'),
    or(isNull(expense.country), eq(expense.country, home)),
    isNull(expense.withdrawnAt),
    or(isNull(expense.reportId), inArray(expense.reportId, drafts)),
  )
}

/**
 * Locks what `askForRates` changes, as every write to an expense does: the reports first, then the expenses. Call it
 * before the settings are locked. Whoever sends has the report by then and waits for the settings, and would otherwise
 * wait for this transaction while it waits for them.
 */
export async function lockUnsentAtHome(tx: Tx, companyId: string, home: string): Promise<void> {
  await tx
    .select({ id: report.id })
    .from(report)
    .where(and(eq(report.companyId, companyId), eq(report.state, 'draft')))
    .orderBy(report.id)
    .for('no key update')
  await tx
    .select({ id: expense.id })
    .from(expense)
    .where(unsentAtHome(tx, companyId, home))
    .orderBy(expense.id)
    .for('no key update')
}

/** Takes the line of the server out of every purchase at home that is not sent. The company goes from printed to rates. */
export async function askForRates(tx: Tx, companyId: string, home: string): Promise<void> {
  const unsent = tx
    .select({ id: expense.id })
    .from(expense)
    .where(unsentAtHome(tx, companyId, home))
  await tx.delete(expenseLine).where(and(eq(expenseLine.companyId, companyId), inArray(expenseLine.expenseId, unsent)))
}

/**
 * The same for a report that is a draft again, and that was sent in `round` while the company kept its taxes as printed.
 * Where accounting has entered a rate since, the lines stay.
 */
export async function askForRatesAgain(
  tx: Tx,
  { companyId, id: reportId, round }: Pick<ReportRow, 'companyId' | 'id' | 'round'>,
): Promise<void> {
  const [sent] = await tx
    .select({ taxMode: SENT_TAX_MODE })
    .from(reportSubmission)
    .where(
      and(
        eq(reportSubmission.companyId, companyId),
        eq(reportSubmission.reportId, reportId),
        eq(reportSubmission.round, round),
      ),
    )
  if (sent?.taxMode !== 'printed') return
  // Held, so that a change at this moment either is seen here or finds the draft.
  const { country, taxMode } = await heldAccountingOf(tx, companyId)
  if (taxMode !== 'rates') return
  const other = alias(expenseLine, 'other')
  const withRate = tx
    .select({ id: other.id })
    .from(other)
    .where(and(eq(other.companyId, companyId), eq(other.expenseId, expense.id), ne(other.vatRate, 0)))
  const inReport = and(unsentAtHome(tx, companyId, country), eq(expense.reportId, reportId), notExists(withRate))
  const printed = tx.select({ id: expense.id }).from(expense).where(inReport)
  await tx.delete(expenseLine).where(and(eq(expenseLine.companyId, companyId), inArray(expenseLine.expenseId, printed)))
}

/** How the company wrote down its taxes when a report was sent, as `sentContent` keeps it. Null for rates. */
export const SENT_TAX_MODE = sql<string | null>`${reportSubmission.content} ->> 'taxMode'`

/** Which of these reports were sent while the taxes were kept as printed. A reversal has the answer of its original. */
export async function sentAsPrinted(tx: Tx, reportIds: readonly string[]): Promise<Set<string>> {
  const sent = alias(report, 'sent')
  const rows = await tx
    .select({ id: report.id })
    .from(report)
    .innerJoin(
      sent,
      and(
        eq(sent.companyId, report.companyId),
        eq(sent.id, sql`case when ${report.reversesId} is null then ${report.id} else ${report.reversesId} end`),
      ),
    )
    .innerJoin(
      reportSubmission,
      and(
        eq(reportSubmission.companyId, sent.companyId),
        eq(reportSubmission.reportId, sent.id),
        eq(reportSubmission.round, sent.round),
      ),
    )
    .where(and(inArray(report.id, [...reportIds]), eq(SENT_TAX_MODE, 'printed')))
  return new Set(rows.map(({ id }) => id))
}
