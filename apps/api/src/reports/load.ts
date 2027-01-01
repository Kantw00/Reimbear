import { type ExpenseFacts, inUnit, isCountry, NO_FACTS, type TaxMode, timeZoneOf, todayIn } from '@reimbear/core'
import type { ReceiptFields } from '@reimbear/reading'
import { and, asc, eq, getTableColumns, inArray, isNotNull, lt, lte, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { Member } from '../auth/guard.ts'
import { notFound } from '../business/ids.ts'
import { reading } from '../db/accounting-schema.ts'
import type { Tx } from '../db/client.ts'
import {
  type ApprovalRow,
  accountingSettings,
  type ExpenseLineRow,
  type ExpenseRow,
  expense,
  expenseLine,
  expenseTax,
  memberView,
  mileageTrip,
  project,
  type ReportCommentRow,
  type ReportRow,
  type ReportStepRow,
  report,
  reportComment,
  reportStep,
  reportSubmission,
  ruleFinding,
} from '../db/expense-schema.ts'
import { companySettings } from '../db/schema.ts'
import type { Deps } from '../deps.ts'
import { sentAsPrinted } from '../expenses/printed.ts'
import { approvalsOf, viewOf } from './access.ts'
import type { BookedExpense, Finding, FullExpense, FullReport } from './shapes.ts'

/**
 * The trip of an expense. A reversal has none of its own: it has that of what it takes back. It is not a `coalesce`,
 * which row-level security would compare with every trip of the company, for it does not count as safe to run first.
 */
export const IS_TRIP_OF_EXPENSE = and(
  eq(mileageTrip.companyId, expense.companyId),
  eq(
    mileageTrip.expenseId,
    sql`case when ${expense.reversesId} is null then ${expense.id} else ${expense.reversesId} end`,
  ),
)

/** What says which day it is for a company. */
const ZONE_COLUMNS = { country: companySettings.country, timeZone: companySettings.timeZone }

/** PostgreSQL takes no schema in the name of what a query locks. */
const held = alias(report, 'held')

/**
 * A report with all that it holds, as the member may see it, or 404 `NOT_FOUND`. Whoever may only see an earlier round
 * gets that round as it was sent, and `asSentInRound` says which.
 *
 * It makes one query for each table at most, however many expenses there are. The report stays as it is until the
 * transaction ends, so that all of this is of one moment. When something is written from it, lock the report first with
 * `lockReports`: two transactions that both start here would then wait for each other.
 */
export async function loadReport(tx: Tx, deps: Deps, member: Member, id: string): Promise<FullReport> {
  const [found] = await tx
    .select({ row: held, company: ZONE_COLUMNS, secondApproverId: accountingSettings.secondApproverId })
    .from(held)
    .innerJoin(companySettings, eq(companySettings.companyId, held.companyId))
    .leftJoin(accountingSettings, eq(accountingSettings.companyId, held.companyId))
    .where(and(eq(held.companyId, member.companyId), eq(held.id, id)))
    // Without it, the owner could take the report back between two queries, and the reader would see the new draft.
    .for('share', { of: held })
  if (!found) throw notFound()
  const { row, company, secondApproverId } = found
  const approvals = await approvalsOf(tx, row)
  const view = await viewOf(tx, deps, member, row, { timeZone: timeZoneOf(company), secondApproverId, approvals })
  if (!view) throw notFound()
  if (view.as === 'sent') return loadSent(tx, row, view.round, approvals)
  return {
    row,
    expenses: await expensesOf(tx, row),
    steps: await stepsOf(tx, row),
    approvals,
    comments: await commentsOf(tx, row),
    asSentInRound: null,
  }
}

async function expensesOf(tx: Tx, { companyId, id, round, state }: ReportRow): Promise<FullExpense[]> {
  const inReport = and(eq(expense.companyId, companyId), eq(expense.reportId, id))
  const expenses = await tx
    .select({ row: expense, trip: mileageTrip, unit: companySettings.distanceUnit, fields: reading.fields })
    .from(expense)
    .innerJoin(companySettings, eq(companySettings.companyId, expense.companyId))
    .leftJoin(mileageTrip, and(eq(mileageTrip.companyId, expense.companyId), eq(mileageTrip.expenseId, expense.id)))
    .leftJoin(reading, and(eq(reading.companyId, expense.companyId), eq(reading.id, expense.readingId)))
    .where(inReport)
    .orderBy(asc(expense.spentOn), asc(expense.createdAt), asc(expense.id))
  // The two are read together, by their position, and each has its own rows.
  const lines = tx
    .select(getTableColumns(expenseLine))
    .from(expenseLine)
    .innerJoin(expense, and(eq(expense.companyId, expenseLine.companyId), eq(expense.id, expenseLine.expenseId)))
    .where(inReport)
    .as('lines')
  const taxes = tx
    .select(getTableColumns(expenseTax))
    .from(expenseTax)
    .innerJoin(expense, and(eq(expense.companyId, expenseTax.companyId), eq(expense.id, expenseTax.expenseId)))
    .where(inReport)
    .as('taxes')
  const parts = await tx
    .select()
    .from(lines)
    .fullJoin(taxes, and(eq(taxes.expenseId, lines.expenseId), eq(taxes.position, lines.position)))
    .orderBy(sql`coalesce(${lines.position}, ${taxes.position})`)
  const findings = await tx
    .select(getTableColumns(ruleFinding))
    .from(ruleFinding)
    .innerJoin(expense, and(eq(expense.companyId, ruleFinding.companyId), eq(expense.id, ruleFinding.expenseId)))
    .where(and(inReport, eq(ruleFinding.reportId, id), eq(ruleFinding.round, round)))
    .orderBy(asc(ruleFinding.kind), asc(ruleFinding.id))

  const linesOf = Map.groupBy(
    parts.flatMap(({ lines }) => lines ?? []),
    ({ expenseId }) => expenseId,
  )
  const taxesOf = Map.groupBy(
    parts.flatMap(({ taxes }) => taxes ?? []),
    ({ expenseId }) => expenseId,
  )
  const findingsOf = Map.groupBy(findings, ({ expenseId }) => expenseId)
  return expenses.map(({ row, trip, unit, fields }) => ({
    row: shownColumns(row),
    lines: linesOf.get(row.id) ?? [],
    taxes: taxesOf.get(row.id) ?? [],
    // What is sent keeps its unit, and a draft has the one that the company counts in now.
    trip: trip && state === 'draft' ? inUnit(unit, trip) : trip,
    reading: fields as ReceiptFields | null,
    findings: (findingsOf.get(row.id) ?? []).map(({ kind, level, rule, detail, otherExpenseId, explanation }) => ({
      kind,
      level,
      rule: rule as Finding['rule'],
      ...(detail !== null && { detail: detail as NonNullable<Finding['detail']> }),
      otherExpenseId,
      explanation,
    })),
  }))
}

/** What happened to a report, up to the round of `row`, in order. */
async function stepsOf(tx: Tx, { companyId, id, round }: ReportRow): Promise<ReportStepRow[]> {
  return (
    tx
      .select()
      .from(reportStep)
      .where(and(eq(reportStep.companyId, companyId), eq(reportStep.reportId, id), lte(reportStep.round, round)))
      // Steps of one transaction can have the same time. The one that made the report has no state before it.
      .orderBy(asc(reportStep.round), sql`${reportStep.fromState} is not null`, asc(reportStep.at), asc(reportStep.id))
  )
}

/** The comments on a report, from the oldest: all of them, or those written before `endOfRound` was sent back. */
async function commentsOf(tx: Tx, { companyId, id }: ReportRow, endOfRound?: number): Promise<ReportCommentRow[]> {
  const ofReport = and(eq(reportComment.companyId, companyId), eq(reportComment.reportId, id))
  const sentBack = tx
    .select({ at: reportStep.at })
    .from(reportStep)
    .where(
      and(
        eq(reportStep.companyId, companyId),
        eq(reportStep.reportId, id),
        eq(reportStep.round, endOfRound ?? 0),
        eq(reportStep.toState, 'draft'),
        isNotNull(reportStep.fromState),
      ),
    )
  return tx
    .select()
    .from(reportComment)
    .where(endOfRound === undefined ? ofReport : and(ofReport, lt(reportComment.createdAt, sentBack)))
    .orderBy(asc(reportComment.createdAt), asc(reportComment.id))
}

/** A row as JSON holds it: its times are texts. */
type AsJson<Row> = {
  [Column in keyof Row]: Row[Column] extends Date
    ? string
    : Row[Column] extends Date | null
      ? string | null
      : Row[Column]
}

/** What `report_submission.content` holds. */
export type SentContent = {
  title: string
  /** Only where the company kept its taxes as printed then. Without it, it had rates. */
  taxMode?: 'printed'
  expenses: (Omit<FullExpense, 'row'> & { row: AsJson<ExpenseRow>; receiptSha256: string | null })[]
}

/**
 * What a submission keeps of a report: all that whoever decides on it was shown, and the SHA-256 of each receipt, given
 * by the id of the receipt.
 */
export function sentContent(
  { row: { title }, expenses }: Pick<FullReport, 'row' | 'expenses'>,
  receipts: ReadonlyMap<string, Buffer>,
  taxMode: TaxMode = 'rates',
): SentContent {
  return {
    title,
    ...(taxMode === 'printed' && { taxMode }),
    expenses: expenses.map(({ row: stored, ...rest }) => {
      const row = shownColumns(stored)
      const sha256 = row.receiptId === null ? null : receipts.get(row.receiptId)
      if (sha256 === undefined) throw new Error('The receipt of an expense was not found')
      return {
        ...rest,
        row: {
          ...row,
          lockedAt: row.lockedAt?.toISOString() ?? null,
          withdrawnAt: row.withdrawnAt?.toISOString() ?? null,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
        },
        receiptSha256: sha256?.toString('hex') ?? null,
      }
    }),
  }
}

/**
 * A row without what only finds duplicates, which a query of the whole table brings along. A hash of the merchant would
 * outlast the name when that is erased.
 */
function shownColumns(stored: ExpenseRow): ExpenseRow {
  const { merchantSha256: _1, receiptSha256: _2, purchaseSha256: _3, ...row } = stored as typeof expense.$inferSelect
  return row
}

/** What was sent before there were policies says nothing of these. */
const BEFORE_POLICIES: Pick<ExpenseRow, keyof ExpenseFacts | 'policyAnswers'> = { ...NO_FACTS, policyAnswers: null }

/** The report as it was sent in a round and until it was sent back, and nothing of what was changed or said since. */
async function loadSent(tx: Tx, now: ReportRow, round: number, approvals: readonly ApprovalRow[]): Promise<FullReport> {
  const [sent] = await tx
    .select()
    .from(reportSubmission)
    .where(
      and(
        eq(reportSubmission.companyId, now.companyId),
        eq(reportSubmission.reportId, now.id),
        eq(reportSubmission.round, round),
      ),
    )
  if (!sent) throw new Error('The submission of the round was not found')
  const content = sent.content as SentContent
  const expenses = content.expenses.map(({ row, trip, receiptSha256: _, ...rest }) => ({
    ...rest,
    // A trip that was sent before distances could be in miles does not say that it has none.
    trip: trip && { ...trip, hundredthsOfMile: trip.hundredthsOfMile ?? null },
    row: {
      ...BEFORE_POLICIES,
      ...row,
      lockedAt: row.lockedAt === null ? null : new Date(row.lockedAt),
      withdrawnAt: row.withdrawnAt === null ? null : new Date(row.withdrawnAt),
      createdAt: new Date(row.createdAt),
      updatedAt: new Date(row.updatedAt),
    },
  }))
  const own = approvals.filter((each) => each.round <= round)
  // A round that is over ended with a draft. Where the report stands since is not told either.
  const row: ReportRow = {
    ...now,
    title: content.title,
    round,
    total: sent.total,
    submittedAt: sent.at,
    state: 'draft',
    level: own.at(-1)?.level ?? 1,
    approvedAt: null,
    reviewedAt: null,
    exportedAt: null,
    reimbursedAt: null,
  }
  const comments = await commentsOf(tx, row, round)
  const sentIds = new Set(expenses.map((each) => each.row.id))
  return {
    row,
    expenses,
    steps: await stepsOf(tx, row),
    approvals: own,
    // One about an expense that had left the report before would tell of it.
    comments: comments.filter(({ expenseId }) => expenseId === null || sentIds.has(expenseId)),
    asSentInRound: round,
  }
}

/**
 * The expenses of reviewed reports as they were booked: by the number of the report, then by day. What the lines, the
 * category and the settings say today plays no part. What was sent while the taxes were kept as printed has no rate: the
 * 0% of its line says only that nothing is claimed back, unless accounting entered a rate since. Nor has a purchase
 * abroad, but in the countries with rules it keeps the 0% that their files always had.
 */
export async function bookedLines(tx: Tx, reportIds: readonly string[]): Promise<BookedExpense[]> {
  if (reportIds.length === 0) return []
  const inReports = inArray(expense.reportId, [...reportIds])
  const expenses = await tx
    .select({
      row: expense,
      reviewedAt: report.reviewedAt,
      companyCurrency: report.currency,
      ownerName: memberView.name,
      company: ZONE_COLUMNS,
      project: project.name,
      from: mileageTrip.fromPlace,
      to: mileageTrip.toPlace,
    })
    .from(expense)
    .innerJoin(report, and(eq(report.companyId, expense.companyId), eq(report.id, expense.reportId)))
    .innerJoin(memberView, and(eq(memberView.companyId, expense.companyId), eq(memberView.userId, expense.ownerId)))
    .innerJoin(companySettings, eq(companySettings.companyId, expense.companyId))
    .leftJoin(project, and(eq(project.companyId, expense.companyId), eq(project.id, expense.projectId)))
    .leftJoin(mileageTrip, IS_TRIP_OF_EXPENSE)
    .where(inReports)
    .orderBy(asc(report.number), asc(expense.spentOn), asc(expense.createdAt), asc(expense.id))
  const lines = await tx
    .select(getTableColumns(expenseLine))
    .from(expenseLine)
    .innerJoin(expense, and(eq(expense.companyId, expenseLine.companyId), eq(expense.id, expenseLine.expenseId)))
    .where(inReports)
    .orderBy(asc(expenseLine.position))
  const linesOf = Map.groupBy(lines, ({ expenseId }) => expenseId)
  const printed = await sentAsPrinted(tx, reportIds)

  return expenses.map(({ row, reviewedAt, companyCurrency, ownerName, company, project, from, to }) => {
    const { amount, currency } = row
    const [first, ...others] = (linesOf.get(row.id) ?? []).map(bookedLine)
    if (!first) throw notBooked()
    const isForeign = currency !== companyCurrency
    const isAbroad = row.country !== null && row.country !== company.country
    const wasPrinted = printed.has(known(row.reportId)) || (isAbroad && !isCountry(company.country))
    const hasNoRate = wasPrinted && [first, ...others].every(({ vatRate }) => vatRate === 0)
    return {
      expenseId: row.id,
      reportId: known(row.reportId),
      ownerId: row.ownerId,
      ownerName,
      spentOn: known(row.spentOn),
      reviewedOn: todayIn(timeZoneOf(company), known(reviewedAt)),
      // The text of an entry is never empty: an expense without a merchant or a trip has the name of its account.
      text: row.merchantLatin ?? row.merchant ?? (from === null ? first.accountName : `${from} - ${to}`),
      receiptId: row.receiptId,
      project,
      original: isForeign ? { amount: known(amount), currency: known(currency) } : null,
      lines: [first, ...others].map((line) => (hasNoRate ? { ...line, vatRate: null } : line)),
    }
  })
}

function bookedLine(line: ExpenseLineRow): BookedExpense['lines'][number] {
  return {
    vatRate: line.vatRate,
    gross: known(line.bookedGross),
    vat: known(line.bookedVat),
    recoverable: known(line.bookedRecoverable),
    account: known(line.bookedAccount),
    accountName: known(line.bookedAccountName),
    vatAccount: line.bookedVatAccount,
    vatAccountName: line.bookedVatAccountName,
  }
}

/** The review leaves none of these empty. */
function known<T>(value: T | null): T {
  if (value === null) throw notBooked()
  return value
}

function notBooked(): Error {
  return new Error('An expense is not booked')
}
