import { can, nextState, type Permission, type ReportAction, type ReportState } from '@reimbear/core'
import { and, eq, sql } from 'drizzle-orm'
import { stillAllowed } from '../auth/still-allowed.ts'
import { notFound, versionGuard } from '../business/ids.ts'
import type { Tx } from '../db/client.ts'
import {
  type ApprovalRow,
  approval,
  memberView,
  type ReportRow,
  report,
  reportStep,
  reportSubmission,
} from '../db/expense-schema.ts'
import { lockReports } from '../db/locks.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { askForRatesAgain } from '../expenses/printed.ts'
import { type HeldEmail, type NoticeKind, notify } from '../notices/notify.ts'
import { accountingOf } from '../settings/service.ts'
import { approversFor, mayKnowOf } from './access.ts'
import type { Actor, ReportTotals } from './shapes.ts'

type Move = {
  companyId: string
  reportId: string
  action: ReportAction
  by: Actor
  /** The version that the person saw. */
  version?: number
  reason?: string
  /** Required to submit. Whether a second approval is needed is decided here. */
  totals?: ReportTotals
  /** Takes the emails instead of the outbox, for whoever moves several reports at once. See `notify`. */
  hold?: HeldEmail[] | undefined
}

/** In what capacity each action is done, and what it answers to a report whose state does not allow it. */
const ACTIONS: Readonly<Record<ReportAction, { as: Actor['as']; refusal: string }>> = {
  submit: { as: 'owner', refusal: 'REPORT_NOT_DRAFT' },
  withdraw: { as: 'owner', refusal: 'ALREADY_DECIDED' },
  approve: { as: 'approver', refusal: 'ALREADY_DECIDED' },
  refuse: { as: 'approver', refusal: 'ALREADY_DECIDED' },
  'ask-correction': { as: 'approver', refusal: 'ALREADY_DECIDED' },
  return: { as: 'accountant', refusal: 'REPORT_NOT_APPROVED' },
  review: { as: 'accountant', refusal: 'REPORT_NOT_APPROVED' },
  export: { as: 'exporter', refusal: 'ALREADY_EXPORTED' },
  reimburse: { as: 'payer', refusal: 'BATCH_CLOSED' },
}

/** The right that each capacity needs. That of an approver is part of who can approve the report. */
const PERMISSIONS: Readonly<Record<Exclude<Actor['as'], 'approver'>, Permission>> = {
  owner: 'expense.create',
  accountant: 'report.review',
  exporter: 'export.create',
  payer: 'payment.prepare',
}

const DECISIONS: Readonly<Partial<Record<ReportAction, ApprovalRow['decision']>>> = {
  approve: 'approved',
  refuse: 'refused',
  'ask-correction': 'correction',
}

const NEEDS_REASON: ReadonlySet<ReportAction> = new Set(['refuse', 'ask-correction', 'return'])
/** What the column holds. */
const LONGEST_REASON = 1000

/** The events that say which content was sent, approved or reviewed. */
const NAMES_CONTENT: ReadonlySet<ReportAction> = new Set(['submit', 'approve', 'review'])

/**
 * Does something to a report that changes where it stands: the only code that writes its state, its round, its level and
 * its times. It keeps the step and the decision, tells those concerned and records the event `report.<action>`, all in
 * the transaction of the caller, and returns the report as it is then.
 *
 * Whoever acts is judged here on what is true when the move is committed. It can therefore refuse after it has written:
 * let the error end the transaction. What the content needs, such as complete expenses, a kept submission or booked
 * lines, is the caller's: do it before, in the same transaction, after locking the report. To move several reports in
 * one transaction, lock them all first: the event makes every other change of the company wait.
 */
export async function moveReport(tx: Tx, deps: Deps, input: Move): Promise<ReportRow> {
  const { companyId, reportId, action, by, version } = input
  const { as, refusal } = ACTIONS[action]
  if (by.as !== as) throw new ApiError(403, 'FORBIDDEN')
  const reason = reasonOf(input)

  const [before] = await lockReports(tx, [reportId])
  if (!before || before.companyId !== companyId) throw notFound()
  if (by.as === 'owner' && by.userId !== before.ownerId) throw notFound()
  // Before anything that tells where the report stands.
  await requireRight(tx, deps, before, by)
  if (version !== undefined) versionGuard(version, before.version)
  const next = nextState(before.state, action, before)
  if (!next) throw new ApiError(409, refusal)

  const submission = NAMES_CONTENT.has(action) ? { sha256: await sentSha256(tx, before) } : {}
  const decision = DECISIONS[action]
  if (by.as === 'approver' && decision) {
    const { id, round, level } = before
    const { userId: actorId, actingFor: actingForId } = by
    // Written first: the database lets no report leave its level without it.
    await tx.insert(approval).values({ companyId, reportId: id, round, level, actorId, actingForId, decision, reason })
  }
  const [after] = await tx
    .update(report)
    .set({
      state: next.state,
      level: next.level,
      round: before.round + (next.newRound ? 1 : 0),
      version: before.version + 1,
      ...timesOf(before.state, next.state),
      ...(action === 'submit' ? await fixedTotals(tx, deps, input) : {}),
    })
    .where(and(eq(report.companyId, companyId), eq(report.id, reportId)))
    .returning()
  if (!after) throw new Error('The report was not changed')
  await tx.insert(reportStep).values({
    companyId,
    reportId,
    round: before.round,
    action,
    fromState: before.state,
    toState: after.state,
    actorId: by.userId,
    reason,
    // Not the start of the transaction: other steps can be written in the same one, and come before this one.
    at: sql`clock_timestamp()`,
  })
  if (next.newRound) await askForRatesAgain(tx, before)

  await tell(tx, deps, input, before, after)
  await deps.audit.recordEvent(tx, {
    companyId,
    actorId: by.userId,
    action: `report.${action}`,
    targetId: reportId,
    data: {
      round: before.round,
      level: before.level,
      ...submission,
      ...(by.as === 'approver' && by.actingFor !== null ? { actingFor: by.actingFor } : {}),
      // An accountant may review their own report, once someone else has approved it.
      ...(action === 'review' && by.userId === before.ownerId ? { own: true } : {}),
    },
  })
  // A change of the rights of a person records an event too. One that this move waited for just now is committed, and
  // any other comes after this move.
  await requireRight(tx, deps, before, by)
  return after
}

function reasonOf({ action, reason }: Move): string | null {
  const text = reason?.trim() || null
  if (text === null && NEEDS_REASON.has(action)) throw new ApiError(422, 'REASON_REQUIRED')
  // Counted as the database counts it.
  if (text !== null && [...text].length > LONGEST_REASON) throw new ApiError(400, 'INVALID_REQUEST')
  return text
}

/** The guard read the roles before the transaction, and they may have been taken away since. */
async function requireRight(tx: Tx, deps: Deps, row: ReportRow, by: Actor): Promise<void> {
  if (by.as === 'approver') {
    if (row.state !== 'submitted') {
      // Nobody can approve it, which only those who know of the report are told.
      if (!(await mayKnowOf(tx, row, by.userId))) throw notFound()
      return
    }
    const { approvers } = await approversFor(tx, deps, row)
    // For whoever cannot approve it, it is the report of someone else.
    if (!approvers.some((each) => each.userId === by.userId && each.actingFor === by.actingFor)) throw notFound()
    return
  }
  await stillAllowed(tx, { companyId: row.companyId, userId: by.userId }, PERMISSIONS[by.as])
}

async function sentSha256(tx: Tx, { companyId, id, round }: ReportRow): Promise<string> {
  const [sent] = await tx
    .select({ sha256: reportSubmission.sha256 })
    .from(reportSubmission)
    .where(
      and(
        eq(reportSubmission.companyId, companyId),
        eq(reportSubmission.reportId, id),
        eq(reportSubmission.round, round),
      ),
    )
  if (!sent) throw new Error('The submission of the report was not found')
  return sent.sha256.toString('hex')
}

/** When the report reached its state. One that goes back to its owner starts again without any. */
function timesOf(from: ReportState, to: ReportState) {
  if (from === to) return {}
  const now = sql`now()`
  return {
    draft: { submittedAt: null, approvedAt: null },
    // What is sent again after its texts were erased has new ones.
    submitted: { submittedAt: now, erasedAt: null },
    approved: { approvedAt: now },
    reviewed: { reviewedAt: now },
    exported: { exportedAt: now },
    reimbursed: { reimbursedAt: now },
  }[to]
}

async function fixedTotals(
  tx: Tx,
  deps: Deps,
  { companyId, totals }: Move,
): Promise<Pick<ReportRow, 'total' | 'needsSecond'>> {
  if (!totals) throw new Error('A report is submitted with its total')
  const { secondApprovalAbove } = await accountingOf(tx, deps, companyId)
  const { total, paidOut } = totals
  return { total, needsSecond: secondApprovalAbove !== null && paidOut > secondApprovalAbove }
}

/**
 * Tells those whom the change concerns. `round` and `action` find the step, and with it the reason. `single` says that it
 * is about an expense that was sent on its own, and not about a report.
 *
 * That a report is reimbursed is told by the caller, who knows what the payment comes to: a person gets one for several
 * reports, less what was reversed.
 */
async function tell(
  tx: Tx,
  deps: Deps,
  { action, by, hold }: Move,
  before: ReportRow,
  after: ReportRow,
): Promise<void> {
  const { companyId, id: reportId, ownerId } = after
  const data = { action, round: String(before.round), level: String(after.level), single: String(after.single) }
  const send = (
    kind: NoticeKind,
    to: readonly string[],
    more: { includeActor?: boolean; isRepeated?: boolean; data?: Record<string, string> } = {},
  ) =>
    notify(tx, deps, {
      companyId,
      kind,
      to,
      actorId: by.userId,
      reportId,
      hold,
      ...more,
      data: { ...data, ...more.data },
    })

  if (after.state === 'submitted') {
    const { approvers } = await approversFor(tx, deps, after)
    const isRepeated = action === 'submit' && (await wasJustWithdrawn(tx, before))
    if (approvers.length > 0) {
      const to = approvers.map(({ userId }) => userId)
      await send('report-submitted', to, { isRepeated })
    } else {
      // Also the one who submits it: no one else may be there to give somebody the role.
      await send('nobody-can-approve', await peopleWho(tx, companyId, 'member.manage'), {
        includeActor: true,
        isRepeated,
      })
    }
  } else if (after.state === 'approved') {
    await send('report-approved', [ownerId])
    await send('report-to-review', await peopleWho(tx, companyId, 'report.review'))
  } else if (action === 'return') {
    await send('report-returned', [ownerId])
    // They have nothing to correct.
    await send('report-returned', await approversOfRound(tx, before), { data: { approved: 'true' } })
  } else if (action === 'refuse' || action === 'ask-correction') {
    await send('report-returned', [ownerId])
  }
}

/** Whether its owner took the report back within the last hour, which ended the round before this one. */
async function wasJustWithdrawn(tx: Tx, { companyId, id, round }: ReportRow): Promise<boolean> {
  const withdrawn = and(
    eq(reportStep.companyId, companyId),
    eq(reportStep.reportId, id),
    eq(reportStep.round, round - 1),
    eq(reportStep.action, 'withdraw'),
    sql`${reportStep.at} > clock_timestamp() - interval '1 hour'`,
  )
  return (await tx.$count(reportStep, withdrawn)) > 0
}

async function peopleWho(tx: Tx, companyId: string, permission: Permission): Promise<string[]> {
  const people = await tx
    .select({ userId: memberView.userId, roles: memberView.roles })
    .from(memberView)
    .where(and(eq(memberView.companyId, companyId), eq(memberView.active, true)))
  return people.filter(({ roles }) => can(roles, permission)).map(({ userId }) => userId)
}

async function approversOfRound(tx: Tx, { companyId, id, round }: ReportRow): Promise<string[]> {
  const approved = await tx
    .select({ actorId: approval.actorId })
    .from(approval)
    .where(
      and(
        eq(approval.companyId, companyId),
        eq(approval.reportId, id),
        eq(approval.round, round),
        eq(approval.decision, 'approved'),
      ),
    )
  return approved.map(({ actorId }) => actorId)
}
