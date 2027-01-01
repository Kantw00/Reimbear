import { inUnit } from '@reimbear/core'
import type { ReceiptFields } from '@reimbear/reading'
import { and, asc, desc, eq, inArray, isNull, ne, type SQL } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { reading } from '../db/accounting-schema.ts'
import type { Tx } from '../db/client.ts'
import {
  type ExpenseRow,
  expense,
  expenseLine,
  expenseTax,
  mileageTrip,
  report,
  reportSubmission,
  ruleFinding,
} from '../db/expense-schema.ts'
import { companySettings } from '../db/schema.ts'
import type { Deps } from '../deps.ts'
import { factsToGive, partsIn, type ShownPolicy, shownPolicy } from '../policy/answers.ts'
import { type WhomToAsk, whomToAsk } from '../policy/whom-to-ask.ts'
import type { Finding, FullExpense } from '../reports/shapes.ts'
import { accountingOf } from '../settings/service.ts'
import { categoriesWithAttendees, hideOthers, judge, missingOf } from './checks.ts'

/** An expense as its owner sees it, or as they let others see it. */
export type ExpenseView = FullExpense & {
  missing: string[]
  /** What the policy says of it: now, or when it was sent. Null where it says nothing. */
  policy: ShownPolicy | null
  /** Whom its owner can talk to, as long as something keeps it from being sent. */
  ask: WhomToAsk | null
}

/** The expense of this person that they did not withdraw. */
export async function ownExpense(tx: Tx, { companyId, userId }: Member, id: string): Promise<ExpenseRow | undefined> {
  const [row] = await tx
    .select()
    .from(expense)
    .where(and(isOwn(companyId, userId), eq(expense.id, id)))
  return row
}

export const isOwn = (companyId: string, ownerId: string): SQL | undefined =>
  and(eq(expense.companyId, companyId), eq(expense.ownerId, ownerId), isNull(expense.withdrawnAt))

/** What belongs to these expenses of one person, in the same order, with what is missing and what was found. */
export async function viewsOf(
  tx: Tx,
  deps: Deps,
  { companyId, userId }: Member,
  rows: readonly ExpenseRow[],
): Promise<ExpenseView[]> {
  if (rows.length === 0) return []
  const parts = await partsOf(tx, companyId, rows)
  const sent = await sentFindings(tx, companyId, rows)
  const drafts = parts.filter(({ row }) => !sent.has(row.id))
  const judged = await judge(tx, deps, companyId, drafts, 'draft')
  const foundNow = new Map([...judged].map(([id, { findings }]) => [id, findings]))
  const found = new Map([...sent, ...(await withExplanations(tx, companyId, drafts, foundNow))])
  const findings = await hideOthers(tx, { companyId, userId }, found)
  const withAttendees = await categoriesWithAttendees(tx, companyId)
  const settings = await accountingOf(tx, deps, companyId)
  // Of a draft that came back, the row still has what was said before.
  const answersOf = (row: ExpenseRow) => (sent.has(row.id) ? row.policyAnswers : (judged.get(row.id)?.policy ?? null))
  const named = await partsIn(tx, { companyId, userId }, rows.map(answersOf))
  const stops = (list: readonly Finding[] | undefined) => list?.some(({ level }) => level === 'block') ?? false
  const ask = [...foundNow.values()].some(stops) ? await whomToAsk(tx, userId) : null
  return parts.map((part) => ({
    ...part,
    findings: findings.get(part.row.id) ?? [],
    missing: [
      ...missingOf(
        part,
        part.row.categoryId !== null && withAttendees.has(part.row.categoryId),
        // What was sent stays as it was written, whatever the company has chosen since.
        sent.has(part.row.id) ? undefined : settings,
      ),
      ...factsToGive(part.row, judged.get(part.row.id)?.policy),
    ],
    policy: shownPolicy(part.row, answersOf(part.row), named),
    ask: stops(foundNow.get(part.row.id)) ? ask : null,
  }))
}

/** The rows of these expenses. Their findings are left empty. */
export async function partsOf(tx: Tx, companyId: string, rows: readonly ExpenseRow[]): Promise<FullExpense[]> {
  const ids = rows.map(({ id }) => id)
  const lines = await tx
    .select()
    .from(expenseLine)
    .where(and(eq(expenseLine.companyId, companyId), inArray(expenseLine.expenseId, ids)))
    .orderBy(asc(expenseLine.position))
  const taxes = await tx
    .select()
    .from(expenseTax)
    .where(and(eq(expenseTax.companyId, companyId), inArray(expenseTax.expenseId, ids)))
    .orderBy(asc(expenseTax.position))
  const trips = await tx
    .select({ trip: mileageTrip, state: report.state, unit: companySettings.distanceUnit })
    .from(mileageTrip)
    .innerJoin(expense, and(eq(expense.companyId, mileageTrip.companyId), eq(expense.id, mileageTrip.expenseId)))
    .innerJoin(companySettings, eq(companySettings.companyId, mileageTrip.companyId))
    .leftJoin(report, and(eq(report.companyId, expense.companyId), eq(report.id, expense.reportId)))
    .where(and(eq(mileageTrip.companyId, companyId), inArray(mileageTrip.expenseId, ids)))
  // What is sent keeps its unit, and a draft has the one that the company counts in now.
  const tripOf = new Map(
    trips.map(({ trip, state, unit }) => [
      trip.expenseId,
      state === null || state === 'draft' ? inUnit(unit, trip) : trip,
    ]),
  )
  const readings = await readingsOf(
    tx,
    companyId,
    rows.map(({ receiptId }) => receiptId).filter((id) => id !== null),
  )
  return rows.map((row) => ({
    row,
    lines: lines.filter(({ expenseId }) => expenseId === row.id),
    taxes: taxes.filter(({ expenseId }) => expenseId === row.id),
    trip: tripOf.get(row.id) ?? null,
    reading: (row.receiptId !== null && readings.get(row.receiptId)) || null,
    findings: [],
  }))
}

/** What was read last on each of these receipts, by the id of the receipt. */
export async function readingsOf(
  tx: Tx,
  companyId: string,
  receiptIds: readonly string[],
): Promise<Map<string, ReceiptFields>> {
  if (receiptIds.length === 0) return new Map()
  const rows = await tx
    .selectDistinctOn([reading.receiptId], { receiptId: reading.receiptId, fields: reading.fields })
    .from(reading)
    .where(
      and(eq(reading.companyId, companyId), inArray(reading.receiptId, [...receiptIds]), eq(reading.state, 'done')),
    )
    .orderBy(reading.receiptId, desc(reading.finishedAt), desc(reading.createdAt))
  // The server wrote them, from a reading that it had checked.
  return new Map(rows.map(({ receiptId, fields }) => [receiptId, fields as ReceiptFields]))
}

/** What is found now, with what the owner said of the same thing when the expense was last sent. */
async function withExplanations(
  tx: Tx,
  companyId: string,
  expenses: readonly FullExpense[],
  found: ReadonlyMap<string, Finding[]>,
): Promise<ReadonlyMap<string, Finding[]>> {
  const ids = expenses.filter(({ row }) => row.lockedAt !== null).map(({ row }) => row.id)
  if (ids.length === 0) return found
  const stored = await tx
    .select({ finding: ruleFinding, sentAt: reportSubmission.at })
    .from(ruleFinding)
    .innerJoin(
      reportSubmission,
      and(
        eq(reportSubmission.companyId, ruleFinding.companyId),
        eq(reportSubmission.reportId, ruleFinding.reportId),
        eq(reportSubmission.round, ruleFinding.round),
      ),
    )
    .where(and(eq(ruleFinding.companyId, companyId), inArray(ruleFinding.expenseId, ids)))
  const lastSaid = new Map(
    expenses.map(({ row }) => {
      const own = stored.filter(({ finding }) => finding.expenseId === row.id)
      // By the time, and not by the round: those of another report count from the start again.
      const last = Math.max(...own.map(({ sentAt }) => sentAt.getTime()))
      const said = own.filter(({ sentAt }) => sentAt.getTime() === last)
      return [row.id, new Map(said.map(({ finding: { kind, explanation } }) => [kind, explanation]))]
    }),
  )
  const reasonFor = (id: string, { kind, rule }: Finding) => {
    const said = lastSaid.get(id)
    // The limit of a category was a rule of its own before the company had a policy.
    const isOldLimit = rule?.kind === 'policy-amount' && rule.rule === 'limit'
    return said?.get(kind) ?? (isOldLimit ? said?.get('limit') : null) ?? null
  }
  return new Map(
    [...found].map(([id, findings]) => [
      id,
      findings.map((finding) => ({ ...finding, explanation: reasonFor(id, finding) })),
    ]),
  )
}

/** The findings of the expenses that were sent, as they were fixed then: a rule that changed since says nothing. */
async function sentFindings(tx: Tx, companyId: string, rows: readonly ExpenseRow[]): Promise<Map<string, Finding[]>> {
  const reportIds = [...new Set(rows.map(({ reportId }) => reportId).filter((id) => id !== null))]
  if (reportIds.length === 0) return new Map()
  const sent = await tx
    .select({ id: report.id, round: report.round })
    .from(report)
    .where(and(eq(report.companyId, companyId), inArray(report.id, reportIds), ne(report.state, 'draft')))
  const rounds = new Map(sent.map(({ id, round }) => [id, round]))
  const roundOf = ({ reportId }: ExpenseRow) => (reportId === null ? undefined : rounds.get(reportId))
  const sentRows = rows.filter((row) => roundOf(row) !== undefined)
  if (sentRows.length === 0) return new Map()
  const stored = await tx
    .select()
    .from(ruleFinding)
    .where(
      and(
        eq(ruleFinding.companyId, companyId),
        inArray(
          ruleFinding.expenseId,
          sentRows.map(({ id }) => id),
        ),
      ),
    )
    .orderBy(asc(ruleFinding.level), asc(ruleFinding.kind), asc(ruleFinding.id))
  return new Map(
    sentRows.map((row) => [
      row.id,
      stored
        .filter(
          ({ expenseId, reportId, round }) =>
            expenseId === row.id && reportId === row.reportId && round === roundOf(row),
        )
        .map(({ kind, level, rule, detail, otherExpenseId, explanation }) => ({
          kind,
          level,
          rule: rule as Finding['rule'],
          ...(detail !== null && { detail: detail as NonNullable<Finding['detail']> }),
          otherExpenseId,
          explanation,
        })),
    ]),
  )
}
