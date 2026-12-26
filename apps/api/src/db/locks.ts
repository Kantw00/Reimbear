import { inArray } from 'drizzle-orm'
import type { Tx } from './client.ts'
import { type ExpenseRow, expense, type ReportRow, report } from './expense-schema.ts'

/**
 * Makes the other transactions that would change these reports, or an expense in them, wait until this one ends, and
 * returns the reports as they are now, in the order of their ids. One that does not exist, or that belongs to another
 * company, is left out.
 *
 * Every write to an expense starts with it: the report that the expense is in, and the one that it moves to. The state
 * is read from the answer, not before. In one transaction, reports are locked before expenses.
 */
export async function lockReports(tx: Tx, ids: readonly string[]): Promise<ReportRow[]> {
  if (ids.length === 0) return []
  // Always in the same order, so that two transactions never wait for each other.
  return tx
    .select()
    .from(report)
    .where(inArray(report.id, [...ids]))
    .orderBy(report.id)
    .for('no key update')
}

/** The same for expenses, after the reports that hold them. */
export async function lockExpenses(tx: Tx, ids: readonly string[]): Promise<ExpenseRow[]> {
  if (ids.length === 0) return []
  return tx
    .select()
    .from(expense)
    .where(inArray(expense.id, [...ids]))
    .orderBy(expense.id)
    .for('no key update')
}
