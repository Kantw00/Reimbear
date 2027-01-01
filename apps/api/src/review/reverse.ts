import { createHash, randomUUID } from 'node:crypto'
import { todayIn } from '@reimbear/core'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { canonicalJson } from '../audit/canonical-json.ts'
import type { Member } from '../auth/guard.ts'
import { stillAllowed } from '../auth/still-allowed.ts'
import { type Created, createOnce, notFound } from '../business/ids.ts'
import type { Tx } from '../db/client.ts'
import { nextNumber } from '../db/counters.ts'
import { expense, expenseLine, expenseTax, type ReportRow, report, reportStep } from '../db/expense-schema.ts'
import { canonicalUuid } from '../db/uuid.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { notify } from '../notices/notify.ts'
import { heldAccountingOf } from '../settings/service.ts'
import { keepReceipts } from './retention.ts'
import { lockForReview } from './service.ts'

/** A report can hold 5,000 lines, and PostgreSQL takes 65,535 values in one statement. */
const LINES_AT_ONCE = 1_000

type Reversal = { id: string; reportId: string; reason: string; bodySha256: Buffer }

/**
 * Takes back a reviewed report with a new one, which is reviewed from the start and holds the negative of each expense.
 * The original stays as it is. The same request sent again finds the reversal of the first.
 */
export async function reverseReport(
  deps: Deps,
  member: Member,
  input: { reportId: string; id: string; reason: string },
): Promise<{ created: Created; reportId: string }> {
  const { companyId, userId } = member
  const id = canonicalUuid(input.id, 'The id of the reversal')
  const reportId = canonicalUuid(input.reportId, 'The report id')
  const reason = input.reason.trim()
  // The reversal belongs to the owner of the report, so what was sent says who reversed it.
  const body = canonicalJson({ actorId: userId, reportId, reason })
  const bodySha256 = createHash('sha256').update(body, 'utf8').digest()

  const created = await withCompany(deps.db, companyId, async (tx) => {
    const original = await lockForReview(tx, member, reportId)
    if (!original) throw notFound()
    return createOnce(tx, { table: report, id, ownerId: original.ownerId, bodySha256 }, (tx) =>
      writeReversal(tx, deps, member, original, { id, reportId, reason, bodySha256 }),
    )
  })
  deps.outbox.dispatchSoon()
  return { created, reportId: id }
}

async function writeReversal(
  tx: Tx,
  deps: Deps,
  member: Member,
  original: ReportRow,
  { id, reportId, reason, bodySha256 }: Reversal,
): Promise<void> {
  const { companyId, userId } = member
  const { ownerId, title, single, currency, total, state, round } = original
  if (original.reversesId !== null) throw new ApiError(409, 'IS_A_REVERSAL')
  if (state === 'draft' || state === 'submitted' || state === 'approved') throw new ApiError(409, 'NOT_REVIEWED')
  if (total === null) throw new Error('A reviewed report has no total')
  const isReversed = await tx.$count(report, and(eq(report.companyId, companyId), eq(report.reversesId, reportId)))
  if (isReversed > 0) throw new ApiError(409, 'ALREADY_REVERSED')

  const settings = await heldAccountingOf(tx, companyId)
  await tx.insert(report).values({
    id,
    companyId,
    ownerId,
    number: await nextNumber(tx, companyId, 'report'),
    title,
    single,
    // It has nothing to approve: it takes back what was.
    state: 'reviewed',
    currency,
    total: -total,
    reviewedAt: sql`now()`,
    reversesId: reportId,
    bodySha256,
  })
  await reverseExpenses(tx, original, id, todayIn(settings.timeZone, new Date()))
  await keepReceipts(tx, settings, id)

  // Each of the two reports tells of the other.
  const step = { companyId, action: 'reverse', actorId: userId, reason } as const
  await tx.insert(reportStep).values([
    { ...step, reportId, round, fromState: state, toState: state },
    { ...step, reportId: id, round: 1, fromState: null, toState: 'reviewed' },
  ])
  await notify(tx, deps, {
    companyId,
    kind: 'report-reversed',
    to: [ownerId],
    actorId: userId,
    reportId,
    data: { action: 'reverse', round: String(round), single: String(single), reversalId: id },
  })
  await deps.audit.recordEvent(tx, {
    companyId,
    actorId: userId,
    action: 'report.reverse',
    targetId: reportId,
    data: { reversalId: id },
  })
  // The log was one more thing to wait for.
  await stillAllowed(tx, member, 'report.review')
}

/** Writes the negative of each expense, on this day, with its taxes and its lines as they were booked. */
async function reverseExpenses(
  tx: Tx,
  { companyId, id: originalId }: ReportRow,
  reportId: string,
  today: string,
): Promise<void> {
  const taken = await tx
    .select()
    .from(expense)
    .where(and(eq(expense.companyId, companyId), eq(expense.reportId, originalId)))
  const reversalOf = new Map(taken.map((row) => [row.id, randomUUID()]))
  const idOf = (expenseId: string): string => {
    const id = reversalOf.get(expenseId)
    if (id === undefined) throw new Error('A row belongs to an expense of another report')
    return id
  }
  await tx.insert(expense).values(
    taken.map(({ version: _, createdAt: _made, updatedAt: _changed, ...row }) => ({
      ...row,
      id: idOf(row.id),
      reportId,
      kind: 'reversal' as const,
      spentOn: today,
      amount: negative(row.amount),
      companyAmount: negative(row.companyAmount),
      // Part of an amount that is negative now.
      tip: null,
      // A reversal is no duplicate of anything, and no rule judges it.
      merchantSha256: null,
      policyAnswers: null,
      reversesId: row.id,
      lockedAt: sql`now()`,
    })),
  )

  const originals = [...reversalOf.keys()]
  const lines = await tx
    .select()
    .from(expenseLine)
    .where(and(eq(expenseLine.companyId, companyId), inArray(expenseLine.expenseId, originals)))
    .orderBy(asc(expenseLine.position))
  const reversed = lines.map(({ id: _, ...line }) => ({
    ...line,
    expenseId: idOf(line.expenseId),
    gross: -line.gross,
    vat: -line.vat,
    bookedGross: negative(line.bookedGross),
    bookedVat: negative(line.bookedVat),
    bookedRecoverable: negative(line.bookedRecoverable),
  }))
  for (let start = 0; start < reversed.length; start += LINES_AT_ONCE) {
    await tx.insert(expenseLine).values(reversed.slice(start, start + LINES_AT_ONCE))
  }
  const taxes = await tx
    .select()
    .from(expenseTax)
    .where(and(eq(expenseTax.companyId, companyId), inArray(expenseTax.expenseId, originals)))
  if (taxes.length === 0) return
  await tx
    .insert(expenseTax)
    .values(taxes.map(({ id: _, ...tax }) => ({ ...tax, expenseId: idOf(tax.expenseId), amount: -tax.amount })))
}

function negative(amount: number | null): number | null {
  return amount === null ? null : -amount
}
