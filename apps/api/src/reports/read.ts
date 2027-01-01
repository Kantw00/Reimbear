import { can, nextState, type Permission, type ReportAction, type ReportState } from '@reimbear/core'
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { cursorTime, decodeCursor, encodeCursor } from '../business/cursor.ts'
import type { Tx } from '../db/client.ts'
import { expense, memberView, type ReportCommentRow, type ReportRow, report } from '../db/expense-schema.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { hideOthers } from '../expenses/checks.ts'
import { type ExpenseView, viewsOf } from '../expenses/view.ts'
import type { Named } from '../people/service.ts'
import { partsIn, shownPolicy } from '../policy/answers.ts'
import { accountingOf } from '../settings/service.ts'
import { approversFor, canReadReport } from './access.ts'
import { type Corrections, correctionsOf } from './corrected.ts'
import { loadReport } from './load.ts'
import type { FullReport } from './shapes.ts'
import { type Whereabouts, whereaboutsOf } from './whereabouts.ts'

/** What a person can do with a report that they read, beside what the engine does. */
export const REPORT_ACTIONS = [
  'edit',
  'delete',
  'submit',
  'withdraw',
  'approve',
  'refuse',
  'ask-correction',
  'correct',
  'return',
  'review',
  'export',
  'reimburse',
  'reverse',
  'comment',
] as const satisfies readonly (ReportAction | 'edit' | 'delete' | 'correct' | 'reverse' | 'comment')[]
export type PossibleAction = (typeof REPORT_ACTIONS)[number]

/** What the company owes for once it is approved, until it is paid. */
const OWED: ReportState[] = ['approved', 'reviewed', 'exported']

/** Who does the next step of a report, once it is approved. */
const NEXT_STEP: Readonly<Partial<Record<ReportState, Permission>>> = {
  approved: 'report.review',
  reviewed: 'export.create',
  exported: 'payment.prepare',
}

export type ListedReport = Pick<
  ReportRow,
  'id' | 'number' | 'title' | 'single' | 'state' | 'version' | 'currency' | 'reversesId' | 'createdAt' | 'submittedAt'
> & {
  /** Fixed at submission. Of a draft, what its expenses come to so far. */
  total: number
  /** How many expenses it holds. */
  count: number
} & Partial<Whereabouts>

/**
 * The reports of the person, from the newest, and what the company owes them. One that was sent, came back and was
 * emptied is left out: nothing can be done with it any more. `details` says where each one is too.
 */
export async function listReports(
  deps: Deps,
  { companyId, userId }: Member,
  { state, details, before, limit }: { state?: ReportState; details?: boolean; before?: string; limit: number },
): Promise<{ reports: ListedReport[]; next: string | null; owed: { amount: number; currency: string } }> {
  const start = before === undefined ? undefined : decodeCursor(before)
  return withCompany(deps.db, companyId, async (tx) => {
    const isOwn = and(eq(report.companyId, companyId), eq(report.ownerId, userId))
    const rows = await tx
      .select({
        row: report,
        at: cursorTime(report.createdAt),
        count: count(expense.id),
        sum: sql`coalesce(sum(${expense.companyAmount}), 0)`.mapWith(Number),
      })
      .from(report)
      .leftJoin(expense, and(eq(expense.companyId, report.companyId), eq(expense.reportId, report.id)))
      .where(
        and(
          isOwn,
          state && eq(report.state, state),
          start && sql`(${report.createdAt}, ${report.id}) < (${start.at}::timestamptz, ${start.id}::uuid)`,
        ),
      )
      .groupBy(report.companyId, report.id)
      .having(sql`${report.state} <> 'draft' or ${report.round} = 1 or count(${expense.id}) > 0`)
      .orderBy(desc(report.createdAt), desc(report.id))
      .limit(limit + 1)
    const page = rows.slice(0, limit)
    const last = page.at(-1)

    const [owed] = await tx
      .select({ amount: sql`coalesce(sum(${report.total}), 0)`.mapWith(Number) })
      .from(report)
      .where(and(isOwn, inArray(report.state, OWED)))
    const settings = await accountingOf(tx, deps, companyId)
    const isAt = details
      ? await whereaboutsOf(
          tx,
          settings,
          page.map(({ row }) => row),
        )
      : () => ({})
    return {
      reports: page.map(({ row, count, sum }) => ({ ...row, count, total: totalOf(row, sum), ...isAt(row) })),
      next: last && rows.length > limit ? encodeCursor({ at: last.at, id: last.row.id }) : null,
      owed: { amount: owed?.amount ?? 0, currency: settings.currency },
    }
  })
}

/** What accounting changed of an expense, with the name of whoever did it last. */
type ShownCorrections = {
  [Field in keyof Corrections]: Omit<NonNullable<Corrections[Field]>, 'actorId'> & { by: Named }
}
type ShownComment = Pick<ReportCommentRow, 'id' | 'body' | 'expenseId' | 'createdAt'> & { by: Named }

/** A report as a member may read it. Times and ids are those of the rows. */
export type ShownReport = {
  row: ReportRow
  owner: Named
  total: number
  /** What was paid in each currency. */
  totals: { currency: string; amount: number }[]
  asSentInRound: number | null
  /** What took this report back. `id` is null for whoever may not read the reversal. */
  reversedBy: { id: string | null; reason: string | null; at: Date } | null
  expenses: (ExpenseView & { comments: ShownComment[]; corrected?: ShownCorrections })[]
  /** Those about the report, and those about an expense that has left it. */
  comments: ShownComment[]
  steps: {
    round: number
    action: string
    from: ReportState | null
    to: ReportState
    by: Named | null
    reason: string | null
    at: Date
  }[]
  approvals: {
    round: number
    level: 1 | 2
    decision: 'approved' | 'refused' | 'correction'
    by: Named
    actingFor: Named | null
    reason: string | null
    at: Date
  }[]
  /** What the person can do now. */
  actions: PossibleAction[]
  /** The names of those who can do the next step. Of a draft, of those who can approve it once it is sent. */
  waitingFor: string[]
}

/** Reads a report for a member, or throws 404 `NOT_FOUND`. */
export async function readReport(deps: Deps, member: Member, id: string): Promise<ShownReport> {
  return withCompany(deps.db, member.companyId, async (tx) => {
    const full = await loadReport(tx, deps, member, id)
    const { row, asSentInRound } = full
    const people = await tx
      .select()
      .from(memberView)
      .where(eq(memberView.companyId, member.companyId))
      .orderBy(asc(memberView.name), asc(memberView.userId))
    const nameOf = new Map(people.map(({ userId, name }) => [userId, name]))
    const named = (userId: string): Named => {
      const name = nameOf.get(userId)
      if (name === undefined) throw new Error('A person of the report was not found')
      return { userId, name }
    }
    const isNow = asSentInRound === null
    const { approvers } = await approversFor(tx, deps, row)
    const step = NEXT_STEP[row.state]
    const next =
      row.state === 'draft' && isNow
        ? (await approversFor(tx, deps, { ...row, state: 'submitted', level: 1 })).approvers
        : approvers
    const waited =
      row.state === 'submitted' || row.state === 'draft'
        ? next.map(({ userId }) => userId)
        : people.filter(({ active, roles }) => active && step && can(roles, step)).map(({ userId }) => userId)

    const comments = full.comments.map(({ id, authorId, body, expenseId, createdAt }) => ({
      id,
      by: named(authorId),
      body,
      expenseId,
      createdAt,
    }))
    const expenses = await expensesFor(tx, deps, member, full)
    const reversedBy = isNow ? await reversalOf(tx, deps, member, full) : null
    const held = new Set(expenses.map((each) => each.row.id))
    const corrections = isNow ? await correctionsOf(tx, row, expenses) : new Map<string, Corrections>()
    const correctedOf = (expenseId: string): ShownCorrections | undefined => {
      const found = corrections.get(expenseId)
      return (
        found &&
        Object.fromEntries(
          Object.entries(found).map(([field, { actorId, ...change }]) => [field, { ...change, by: named(actorId) }]),
        )
      )
    }
    return {
      row,
      owner: named(row.ownerId),
      total: totalOf(isNow ? row : { ...row, state: 'submitted' }, sumOf(expenses)),
      totals: totalsOf(expenses),
      asSentInRound,
      reversedBy,
      expenses: expenses.map((each) => {
        const corrected = correctedOf(each.row.id)
        return {
          ...each,
          comments: comments.filter(({ expenseId }) => expenseId === each.row.id),
          ...(corrected && { corrected }),
        }
      }),
      comments: comments.filter(({ expenseId }) => expenseId === null || !held.has(expenseId)),
      steps: full.steps.map(({ round, action, fromState, toState, actorId, reason, at }) => ({
        round,
        action,
        from: fromState,
        to: toState,
        by: actorId === null ? null : named(actorId),
        reason,
        at,
      })),
      approvals: full.approvals.map(({ round, level, decision, actorId, actingForId, reason, decidedAt }) => ({
        round,
        level,
        decision,
        by: named(actorId),
        actingFor: actingForId === null ? null : named(actingForId),
        reason,
        at: decidedAt,
      })),
      actions: isNow
        ? actionsFor(member, row, {
            isEmpty: expenses.length === 0,
            canApprove: approvers.some(({ userId }) => userId === member.userId),
            isReversed: reversedBy !== null,
          })
        : [],
      waitingFor: isNow ? [...new Set(waited)].map((userId) => named(userId).name) : [],
    }
  })
}

/** The draft of the person as it is judged now, and any other report as it was judged when it was sent. */
async function expensesFor(tx: Tx, deps: Deps, member: Member, full: FullReport): Promise<ExpenseView[]> {
  const { row, asSentInRound, expenses } = full
  if (asSentInRound === null && row.state === 'draft') {
    return viewsOf(
      tx,
      deps,
      member,
      expenses.map((each) => each.row),
    )
  }
  const findings = await hideOthers(tx, member, new Map(expenses.map((each) => [each.row.id, each.findings])))
  // What else the owner spent is for nobody else, and what is in a sum would tell of it.
  const named =
    row.ownerId === member.userId
      ? await partsIn(
          tx,
          member,
          expenses.map((each) => each.row.policyAnswers),
        )
      : undefined
  return expenses.map((each) => ({
    ...each,
    findings: findings.get(each.row.id) ?? [],
    missing: [],
    policy: shownPolicy(each.row, each.row.policyAnswers, named),
    ask: null,
  }))
}

/** What a member can do with a report that they read as it is now. Each route checks it again. */
function actionsFor(
  { userId, roles }: Member,
  row: ReportRow,
  { isEmpty, canApprove, isReversed }: { isEmpty: boolean; canApprove: boolean; isReversed: boolean },
): PossibleAction[] {
  const { state, single, round, reversesId, erasedAt } = row
  const isOwner = row.ownerId === userId && can(roles, 'expense.create')
  const isAccountant = can(roles, 'report.review')
  const isBooked = state === 'reviewed' || state === 'exported' || state === 'reimbursed'
  const leads = (action: ReportAction) => nextState(state, action, row) !== null
  const possible: Record<PossibleAction, boolean> = {
    edit: isOwner && state === 'draft' && !single,
    delete: isOwner && state === 'draft' && !single && round === 1,
    submit: isOwner && leads('submit') && !isEmpty,
    withdraw: isOwner && leads('withdraw'),
    approve: canApprove,
    refuse: canApprove,
    'ask-correction': canApprove,
    correct: isAccountant && state === 'approved',
    return: isAccountant && leads('return'),
    review: isAccountant && leads('review'),
    export: can(roles, 'export.create') && leads('export'),
    reimburse: can(roles, 'payment.prepare') && leads('reimburse'),
    reverse: isAccountant && isBooked && reversesId === null && !isReversed,
    comment: state !== 'reimbursed' && erasedAt === null,
  }
  return REPORT_ACTIONS.filter((action) => possible[action])
}

/** The reversal of a report, with the reason that the report itself keeps, or null when there is none. */
async function reversalOf(
  tx: Tx,
  deps: Deps,
  member: Member,
  { row: { companyId, id }, steps }: FullReport,
): Promise<ShownReport['reversedBy']> {
  const [reversal] = await tx
    .select()
    .from(report)
    .where(and(eq(report.companyId, companyId), eq(report.reversesId, id)))
  if (!reversal) return null
  return {
    // An approver of the report has decided nothing on its reversal, and cannot open it.
    id: (await canReadReport(tx, deps, member, reversal)) ? reversal.id : null,
    reason: steps.findLast(({ action }) => action === 'reverse')?.reason ?? null,
    at: reversal.createdAt,
  }
}

/** A draft that came back still has the total of what was sent. */
function totalOf({ state, total }: Pick<ReportRow, 'state' | 'total'>, sum: number): number {
  return state === 'draft' || total === null ? sum : total
}

function sumOf(expenses: readonly ExpenseView[]): number {
  return expenses.reduce((sum, { row }) => sum + (row.companyAmount ?? 0), 0)
}

function totalsOf(expenses: readonly ExpenseView[]): { currency: string; amount: number }[] {
  const amounts = new Map<string, number>()
  for (const { row } of expenses) {
    if (row.currency !== null && row.amount !== null) {
      amounts.set(row.currency, (amounts.get(row.currency) ?? 0) + row.amount)
    }
  }
  return [...amounts]
    .map(([currency, amount]) => ({ currency, amount }))
    .sort((a, b) => (a.currency < b.currency ? -1 : 1))
}
