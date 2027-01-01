import { approversOf, can, todayIn } from '@reimbear/core'
import { and, asc, eq } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import type { Tx } from '../db/client.ts'
import { type ApprovalRow, approval, memberView, type ReportRow } from '../db/expense-schema.ts'
import { colleaguesOf } from '../db/people.ts'
import type { Deps } from '../deps.ts'
import { accountingOf } from '../settings/service.ts'
import type { AccountingSettings } from './shapes.ts'

/** What decides who can approve a report, beside the people, for a caller that has read it already in `tx`. */
export type Known = Pick<AccountingSettings, 'timeZone' | 'secondApproverId'> & { approvals: readonly ApprovalRow[] }

/**
 * Who can approve a report at the level that it waits for, asked again each time. Nobody can when it does not wait for
 * an approval.
 */
export async function approversFor(
  tx: Tx,
  deps: Deps,
  report: ReportRow,
  known?: Known,
): Promise<ReturnType<typeof approversOf>> {
  const { companyId, ownerId, level, round, state } = report
  if (state !== 'submitted') return { approvers: [], fallback: false }
  const { timeZone, secondApproverId } = known ?? (await accountingOf(tx, deps, companyId))
  const approvals = known?.approvals ?? (await approvalsOf(tx, report))
  const other = approvals.find((each) => each.round === round && each.level !== level && each.decision === 'approved')
  return approversOf({
    ownerId,
    level,
    today: todayIn(timeZone, new Date()),
    secondApproverId,
    otherLevelApproverId: other?.actorId ?? null,
    colleagues: await colleaguesOf(tx),
  })
}

/** Every decision on a report, in the order of its rounds and levels. */
export async function approvalsOf(tx: Tx, { companyId, id }: ReportRow): Promise<ApprovalRow[]> {
  return tx
    .select()
    .from(approval)
    .where(and(eq(approval.companyId, companyId), eq(approval.reportId, id)))
    .orderBy(asc(approval.round), asc(approval.level))
}

/**
 * What a member may see of a report of their company: the report as it is, only an earlier round as it was sent, or
 * nothing.
 */
export type ReportView = { as: 'now' } | { as: 'sent'; round: number } | null

export async function viewOf(
  tx: Tx,
  deps: Deps,
  member: Member,
  report: ReportRow,
  known?: Known,
): Promise<ReportView> {
  if (report.ownerId === member.userId) return { as: 'now' }
  const approvals = known?.approvals ?? (await approvalsOf(tx, report))
  const decided = lastDecidedRound(approvals, member.userId)
  // A draft is its owner's alone, whatever else the person may do.
  if (report.state !== 'draft') {
    if (can(member.roles, 'report.review') || decided === report.round) return { as: 'now' }
    const { approvers } = await approversFor(tx, deps, report, known)
    if (approvers.some(({ userId }) => userId === member.userId)) return { as: 'now' }
  }
  // Whoever decided on it before sees that, and not what the owner changed or what was said since.
  return decided === null ? null : { as: 'sent', round: decided }
}

/**
 * Whether a member may read a report of their company as it is now, with all that it holds. `report` was read in `tx`.
 * It is false for whoever may only see an earlier round: `loadReport` gives them that round.
 */
export async function canReadReport(tx: Tx, deps: Deps, member: Member, report: ReportRow): Promise<boolean> {
  return (await viewOf(tx, deps, member, report))?.as === 'now'
}

/**
 * Whether a person may be told that a report which waits for no approval is there: they own it, they decided on it once,
 * or they review reports and it is no draft.
 */
export async function mayKnowOf(tx: Tx, report: ReportRow, userId: string): Promise<boolean> {
  const [person] = await tx
    .select({ active: memberView.active, roles: memberView.roles })
    .from(memberView)
    .where(and(eq(memberView.companyId, report.companyId), eq(memberView.userId, userId)))
  if (!person?.active) return false
  if (report.ownerId === userId) return true
  if (report.state !== 'draft' && can(person.roles, 'report.review')) return true
  return lastDecidedRound(await approvalsOf(tx, report), userId) !== null
}

/** `approvals` are in the order of `approvalsOf`. */
function lastDecidedRound(approvals: readonly ApprovalRow[], userId: string): number | null {
  return approvals.findLast(({ actorId }) => actorId === userId)?.round ?? null
}
