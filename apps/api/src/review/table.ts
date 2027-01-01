import type { ReceiptFields } from '@reimbear/reading'
import { type AnyColumn, and, asc, desc, eq, gte, inArray, lte, ne, type SQL, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { cursorTime, decodeCursor, encodeCursor } from '../business/cursor.ts'
import { reading } from '../db/accounting-schema.ts'
import type { Tx } from '../db/client.ts'
import {
  category,
  type ExpenseLineRow,
  expense,
  expenseLine,
  expenseTax,
  memberView,
  mileageTrip,
  project,
  type ReportRow,
  report,
  ruleFinding,
} from '../db/expense-schema.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { sentAsPrinted } from '../expenses/printed.ts'
import { shownDistance } from '../mileage/distance.ts'
import { shownPolicy } from '../policy/answers.ts'
import { IS_TRIP_OF_EXPENSE } from '../reports/load.ts'
import type { Finding } from '../reports/shapes.ts'
import { accountingOf } from '../settings/service.ts'
import { bookExpense, bookedOf, chartOf } from './booking.ts'

export type ReviewFilter = {
  state?: ReportRow['state']
  person?: string
  /** The days of the expenses, both included. */
  from?: string
  to?: string
}

const IN_REPORT = and(eq(report.companyId, expense.companyId), eq(report.id, expense.reportId))

/** A reversal is never submitted: it is there from its review on. */
const SENT_AT = sql`coalesce(${report.submittedAt}, ${report.reviewedAt})`

/**
 * The expenses of the reports that were sent, from the report that was sent last, with the totals of all that the
 * filter finds. A draft is its owner's alone.
 */
export async function listReview(
  deps: Deps,
  companyId: string,
  { before, limit, ...filter }: ReviewFilter & { before?: string; limit: number },
) {
  const start = before === undefined ? undefined : decodeCursor(before)
  const { state, person, from, to } = filter
  const isFound = and(
    eq(expense.companyId, companyId),
    ne(report.state, 'draft'),
    state && eq(report.state, state),
    person === undefined ? undefined : eq(expense.ownerId, person),
    from === undefined ? undefined : gte(expense.spentOn, from),
    to === undefined ? undefined : lte(expense.spentOn, to),
  )
  return withCompany(deps.db, companyId, async (tx) => {
    const found = await tx
      // It takes what it writes in SQL as it is, a column or not.
      .select({ id: expense.id, reportId: report.id, at: cursorTime(SENT_AT as unknown as AnyColumn) })
      .from(expense)
      .innerJoin(report, IN_REPORT)
      .where(and(isFound, start && sql`(${SENT_AT}, ${expense.id}) < (${start.at}::timestamptz, ${start.id}::uuid)`))
      .orderBy(desc(SENT_AT), desc(expense.id))
      // One more than the page tells whether another page follows.
      .limit(limit + 1)
    const page = found.slice(0, limit)
    const last = page.at(-1)
    // Without it, an owner could change an expense that comes back to them while its parts are read.
    await tx
      .select({ id: report.id })
      .from(report)
      .where(
        and(
          eq(report.companyId, companyId),
          inArray(
            report.id,
            page.map(({ reportId }) => reportId),
          ),
        ),
      )
      .orderBy(asc(report.id))
      .for('share')
    const [totals] = await tx
      .select({
        expenses: sql`count(*)`.mapWith(Number),
        amount: sql`coalesce(sum(${expense.companyAmount}), 0)`.mapWith(Number),
      })
      .from(expense)
      .innerJoin(report, IN_REPORT)
      .where(isFound)
    const { currency } = await accountingOf(tx, deps, companyId)
    return {
      expenses: await reviewRows(
        tx,
        deps,
        companyId,
        page.map(({ id }) => id),
      ),
      totals: { expenses: totals?.expenses ?? 0, amount: totals?.amount ?? 0, currency },
      next: last && found.length > limit ? encodeCursor(last) : null,
    }
  })
}

/** These expenses as the accountant sees them, in the same order. One whose report is a draft now is left out. */
export async function reviewRows(tx: Tx, deps: Deps, companyId: string, ids: readonly string[]) {
  if (ids.length === 0) return []
  const settings = await accountingOf(tx, deps, companyId)
  const chart = await chartOf(tx, companyId)
  const rows = await tx
    .select({
      row: expense,
      report,
      ownerName: memberView.name,
      category: { id: category.id, name: category.name },
      project: { id: project.id, name: project.name },
      trip: {
        from: mileageTrip.fromPlace,
        to: mileageTrip.toPlace,
        metres: mileageTrip.metres,
        hundredthsOfMile: mileageTrip.hundredthsOfMile,
      },
      fields: reading.fields,
    })
    .from(expense)
    .innerJoin(report, IN_REPORT)
    .innerJoin(memberView, and(eq(memberView.companyId, expense.companyId), eq(memberView.userId, expense.ownerId)))
    .leftJoin(category, and(eq(category.companyId, expense.companyId), eq(category.id, expense.categoryId)))
    .leftJoin(project, and(eq(project.companyId, expense.companyId), eq(project.id, expense.projectId)))
    .leftJoin(mileageTrip, IS_TRIP_OF_EXPENSE)
    .leftJoin(reading, and(eq(reading.companyId, expense.companyId), eq(reading.id, expense.readingId)))
    .where(and(eq(expense.companyId, companyId), inArray(expense.id, [...ids]), ne(report.state, 'draft')))
  const lines = await tx
    .select()
    .from(expenseLine)
    .where(and(eq(expenseLine.companyId, companyId), inArray(expenseLine.expenseId, [...ids])))
    .orderBy(asc(expenseLine.position))
  const taxes = await tx
    .select()
    .from(expenseTax)
    .where(and(eq(expenseTax.companyId, companyId), inArray(expenseTax.expenseId, [...ids])))
    .orderBy(asc(expenseTax.position))
  const findings = await findingsOf(tx, companyId, ids)
  const reportIds = [...new Set(rows.map(({ report }) => report.id))]
  const wholes = await wholesOf(tx, companyId, reportIds)
  const reversed = await reversedAmong(tx, companyId, reportIds)
  const printed = await sentAsPrinted(tx, reportIds)

  const linesOf = Map.groupBy(lines, ({ expenseId }) => expenseId)
  const taxesOf = Map.groupBy(taxes, ({ expenseId }) => expenseId)
  const found = new Map(rows.map((each) => [each.row.id, each]))
  return ids.flatMap((id) => {
    const each = found.get(id)
    if (!each) return []
    const { row, report, ownerName, category, project, trip, fields } = each
    const own = linesOf.get(id) ?? []
    // What is booked no longer follows the category or the settings.
    const isBooked = report.reviewedAt !== null
    const bookings = isBooked ? own.map(bookedOf) : bookExpense(row, own, settings, chart)
    return [
      {
        report: {
          id: report.id,
          number: report.number,
          title: report.title,
          single: report.single,
          state: report.state,
          version: report.version,
          reversesId: report.reversesId,
          reversed: reversed.has(report.id),
          submittedAt: report.submittedAt?.toISOString() ?? null,
          ...(wholes.get(report.id) ?? { expenses: 0, amount: 0 }),
          ...(printed.has(report.id) && { sentAsPrinted: true }),
        },
        owner: { userId: row.ownerId, name: ownerName },
        id,
        version: row.version,
        kind: row.kind,
        spentOn: row.spentOn,
        merchant: row.merchant,
        merchantLatin: row.merchantLatin,
        note: row.note,
        trip: trip && { from: trip.from, to: trip.to, ...shownDistance(trip) },
        country: row.country,
        currency: row.currency,
        currencyDigits: row.currencyDigits,
        amount: row.amount,
        companyAmount: row.companyAmount,
        rate: row.rate,
        rateSource: row.rateSource,
        rateDay: row.rateDay,
        receiptId: row.receiptId,
        category,
        project,
        taxes: (taxesOf.get(id) ?? []).map(({ label, rate, amount }) => ({ label, rate, amount })),
        findings: findings.get(id) ?? [],
        policy: shownPolicy(row, row.policyAnswers),
        doubts: doubtsOf(fields as Partial<ReceiptFields> | null),
        lines: own.map((line, index) => ({ position: line.position, ...ownPartOf(line), ...bookings[index] })),
      },
    ]
  })
}

/** How many expenses each report has and what they come to, whatever part of it is asked for. */
async function wholesOf(tx: Tx, companyId: string, reportIds: readonly string[]) {
  const rows = await tx
    .select({
      id: expense.reportId,
      expenses: sql`count(*)`.mapWith(Number),
      amount: sql`coalesce(sum(${expense.companyAmount}), 0)`.mapWith(Number),
    })
    .from(expense)
    .where(and(eq(expense.companyId, companyId), inArray(expense.reportId, [...reportIds])))
    .groupBy(expense.reportId)
  return new Map(rows.map(({ id, ...whole }) => [id, whole]))
}

/**
 * Those of these reports that were taken back. Their reversal can be of another state or day than what is asked for.
 */
async function reversedAmong(tx: Tx, companyId: string, reportIds: readonly string[]): Promise<Set<string | null>> {
  const rows = await tx
    .select({ id: report.reversesId })
    .from(report)
    .where(and(eq(report.companyId, companyId), inArray(report.reversesId, [...reportIds])))
  return new Set(rows.map(({ id }) => id))
}

/** What the owner and the accountant say of a line. Null where the category decides. */
export function ownPartOf({ vatRate, gross, vat, account, vatAccount, recoveryPercent }: OwnPart): OwnPart {
  return { vatRate, gross, vat, account, vatAccount, recoveryPercent }
}
export type OwnPart = Pick<ExpenseLineRow, 'vatRate' | 'gross' | 'vat' | 'account' | 'vatAccount' | 'recoveryPercent'>

export const DOUBTED_FIELDS = [
  'merchant',
  'country',
  'date',
  'total',
  'currency',
  'taxes',
  'tip',
  'kind',
] as const satisfies readonly (keyof ReceiptFields)[]

/** The fields that the reading of the receipt was not certain of. */
function doubtsOf(fields: Partial<ReceiptFields> | null): (typeof DOUBTED_FIELDS)[number][] {
  return DOUBTED_FIELDS.filter((name) => fields?.[name]?.certain === false)
}

/** What was found when each expense was sent in the present round of its report, by the id of the expense. */
async function findingsOf(tx: Tx, companyId: string, ids: readonly string[]): Promise<Map<string, Finding[]>> {
  const other = alias(expense, 'other')
  const otherReport = alias(report, 'other_report')
  const rows = await tx
    .select({ finding: ruleFinding, sentOther: otherReport.id })
    .from(ruleFinding)
    .innerJoin(expense, and(eq(expense.companyId, ruleFinding.companyId), eq(expense.id, ruleFinding.expenseId)))
    .innerJoin(report, IN_REPORT)
    .leftJoin(other, and(eq(other.companyId, ruleFinding.companyId), eq(other.id, ruleFinding.otherExpenseId)))
    .leftJoin(otherReport, and(eq(otherReport.companyId, other.companyId), isSent(other, otherReport)))
    .where(
      and(
        eq(ruleFinding.companyId, companyId),
        inArray(ruleFinding.expenseId, [...ids]),
        eq(ruleFinding.reportId, report.id),
        eq(ruleFinding.round, report.round),
      ),
    )
    .orderBy(asc(ruleFinding.level), asc(ruleFinding.kind), asc(ruleFinding.id))
  return new Map(
    [...Map.groupBy(rows, ({ finding }) => finding.expenseId)].map(([id, found]) => [
      id,
      found.map(({ finding: { kind, level, rule, detail, otherExpenseId, explanation }, sentOther }) => ({
        kind,
        level,
        rule: rule as Finding['rule'],
        ...(detail === null ? {} : { detail: detail as NonNullable<Finding['detail']> }),
        // One that its owner has not sent, or took back, is theirs alone.
        otherExpenseId: sentOther === null ? null : otherExpenseId,
        explanation,
      })),
    ]),
  )
}

function isSent(sent: { reportId: AnyColumn }, inReport: { id: AnyColumn; state: AnyColumn }): SQL | undefined {
  return and(eq(inReport.id, sent.reportId), ne(inReport.state, 'draft'))
}
