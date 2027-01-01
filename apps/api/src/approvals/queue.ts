import { approversOf, todayIn } from '@reimbear/core'
import { and, asc, count, desc, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { cursorTime, encodeCursor, type Position } from '../business/cursor.ts'
import type { Tx } from '../db/client.ts'
import { approval, expense, memberView, report, ruleFinding } from '../db/expense-schema.ts'
import { colleaguesOf } from '../db/people.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import type { Named } from '../people/service.ts'
import { wasNotChecked } from '../policy/answers.ts'
import type { Finding } from '../reports/shapes.ts'
import { accountingOf } from '../settings/service.ts'

/** A report that waits for a decision of the person who asks. */
export type Waiting = {
  id: string
  number: number
  /** For an expense that was sent on its own, its merchant or its trip: its report was named so when it was sent. */
  title: string
  /** Whether it is one expense that was sent on its own, which nobody is told is a report. */
  single: boolean
  version: number
  owner: Named
  submittedAt: string
  total: number
  currency: string
  /** What was paid in each currency. */
  totals: { currency: string; amount: number }[]
  /** How many expenses it holds. */
  count: number
  /** How often each thing was found when the report was submitted. */
  findings: (Pick<Finding, 'kind' | 'level'> & { count: number })[]
  /** Whether anything was found. The report is then not approved with others: it has to be opened. */
  flagged: boolean
  /**
   * Whether a limit of the policy was not checked, because a fact was missing. Nothing is held against anybody, and it
   * is not within the policy either: the report has to be opened too.
   */
  notChecked: boolean
  /** The absent person whom the caller replaces for this report. */
  actingFor: Named | null
  level: 1 | 2
}

type Candidate = { id: string; at: string; version: number; actingFor: string | null }

/**
 * The reports that a member can decide on now, from the latest submission. Who can approve is calculated for each
 * report that waits, so that a new manager or an absence counts at once.
 */
export async function listWaiting(
  deps: Deps,
  member: Member,
  page: { before: Position | undefined; limit: number },
): Promise<{ reports: Waiting[]; next: string | null }> {
  return withCompany(deps.db, member.companyId, async (tx) => {
    const candidates = await decidableBy(tx, deps, member, page.before)
    const shown = candidates.slice(0, page.limit)
    const last = shown.at(-1)
    return {
      reports: await describe(tx, member.companyId, shown),
      next: last && candidates.length > page.limit ? encodeCursor(last) : null,
    }
  })
}

async function decidableBy(
  tx: Tx,
  deps: Deps,
  { companyId, userId }: Member,
  before: Position | undefined,
): Promise<Candidate[]> {
  const waiting = await tx
    .select({
      id: report.id,
      ownerId: report.ownerId,
      level: report.level,
      version: report.version,
      at: cursorTime(report.submittedAt),
      otherLevelApproverId: approval.actorId,
    })
    .from(report)
    // One at most: a level is decided once in a round.
    .leftJoin(
      approval,
      and(
        eq(approval.companyId, report.companyId),
        eq(approval.reportId, report.id),
        eq(approval.round, report.round),
        ne(approval.level, report.level),
        eq(approval.decision, 'approved'),
      ),
    )
    .where(
      and(
        eq(report.companyId, companyId),
        eq(report.state, 'submitted'),
        before && sql`(${report.submittedAt}, ${report.id}) < (${before.at}::timestamptz, ${before.id}::uuid)`,
      ),
    )
    .orderBy(desc(report.submittedAt), desc(report.id))
  if (waiting.length === 0) return []

  const { timeZone, secondApproverId } = await accountingOf(tx, deps, companyId)
  const colleagues = await colleaguesOf(tx)
  const today = todayIn(timeZone, new Date())
  return waiting.flatMap(({ id, at, version, ownerId, level, otherLevelApproverId }) => {
    const { approvers } = approversOf({ ownerId, level, today, secondApproverId, otherLevelApproverId, colleagues })
    const own = approvers.find((each) => each.userId === userId)
    return own ? [{ id, at, version, actingFor: own.actingFor }] : []
  })
}

async function describe(tx: Tx, companyId: string, candidates: readonly Candidate[]): Promise<Waiting[]> {
  if (candidates.length === 0) return []
  const isShown = and(
    eq(report.companyId, companyId),
    inArray(
      report.id,
      candidates.map(({ id }) => id),
    ),
  )
  const rows = await tx
    .select({
      id: report.id,
      number: report.number,
      title: report.title,
      single: report.single,
      version: report.version,
      ownerId: report.ownerId,
      submittedAt: report.submittedAt,
      total: report.total,
      currency: report.currency,
      level: report.level,
      count: count(expense.id),
      notChecked: sql<boolean>`bool_or(${wasNotChecked})`,
    })
    .from(report)
    .leftJoin(expense, and(eq(expense.companyId, report.companyId), eq(expense.reportId, report.id)))
    .where(isShown)
    .groupBy(report.companyId, report.id)
  const paid = await tx
    .select({
      reportId: report.id,
      currency: sql<string>`${expense.currency}`,
      amount: sql`sum(${expense.amount})`.mapWith(Number),
    })
    .from(report)
    .innerJoin(expense, and(eq(expense.companyId, report.companyId), eq(expense.reportId, report.id)))
    .where(and(isShown, isNotNull(expense.currency), isNotNull(expense.amount)))
    .groupBy(report.id, expense.currency)
    .orderBy(asc(expense.currency))
  const findings = await tx
    .select({ reportId: report.id, kind: ruleFinding.kind, level: ruleFinding.level, count: count() })
    .from(report)
    .innerJoin(expense, and(eq(expense.companyId, report.companyId), eq(expense.reportId, report.id)))
    .innerJoin(
      ruleFinding,
      and(
        eq(ruleFinding.companyId, expense.companyId),
        eq(ruleFinding.expenseId, expense.id),
        eq(ruleFinding.reportId, report.id),
        eq(ruleFinding.round, report.round),
      ),
    )
    .where(isShown)
    .groupBy(report.id, ruleFinding.kind, ruleFinding.level)
    .orderBy(asc(ruleFinding.kind), asc(ruleFinding.level))
  const named = [...rows.map(({ ownerId }) => ownerId), ...candidates.flatMap(({ actingFor }) => actingFor ?? [])]
  const people = await tx
    .select({ userId: memberView.userId, name: memberView.name })
    .from(memberView)
    .where(and(eq(memberView.companyId, companyId), inArray(memberView.userId, named)))

  const rowOf = new Map(rows.map((row) => [row.id, row]))
  const findingsOf = Map.groupBy(findings, ({ reportId }) => reportId)
  const paidIn = Map.groupBy(paid, ({ reportId }) => reportId)
  const nameOf = new Map(people.map(({ userId, name }) => [userId, name]))
  const person = (userId: string): Named => {
    const name = nameOf.get(userId)
    if (name === undefined) throw new Error('A person of the report was not found')
    return { userId, name }
  }
  return candidates.flatMap(({ id, version, actingFor }) => {
    const row = rowOf.get(id)
    // It moved since the first query: it may be a draft again, or wait for someone else.
    if (!row || row.version !== version || row.total === null || row.submittedAt === null) return []
    const { number, title, single, ownerId, submittedAt, total, currency, count, notChecked, level } = row
    const found = (findingsOf.get(id) ?? []).map(({ reportId: _, ...finding }) => finding)
    return [
      {
        id,
        number,
        title,
        single,
        version,
        owner: person(ownerId),
        submittedAt: submittedAt.toISOString(),
        total,
        currency,
        totals: (paidIn.get(id) ?? []).map(({ reportId: _, ...part }) => part),
        count,
        findings: found,
        flagged: found.length > 0,
        notChecked,
        actingFor: actingFor === null ? null : person(actingFor),
        level,
      },
    ]
  })
}
