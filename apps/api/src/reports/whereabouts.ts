import { approversOf, todayIn } from '@reimbear/core'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import type { Tx } from '../db/client.ts'
import { approval, memberView, type ReportRow, type ReportStepRow, reportStep } from '../db/expense-schema.ts'
import { colleaguesOf } from '../db/people.ts'
import type { AccountingSettings } from './shapes.ts'

/** Where a report is, beyond its state: what its page tells too, for all the reports of a list at once. */
export type Whereabouts = {
  /** The names of those who can approve it now. Empty when it waits for no approval, or when nobody can. */
  waitingFor: string[]
  /** For a draft that someone else sent back: how, and in which words. */
  returned: { action: (typeof RETURNS)[number]; reason: string | null } | null
}

/** What brings a report back to its owner, beside its owner. */
export const RETURNS = ['refuse', 'ask-correction', 'return'] as const satisfies readonly ReportStepRow['action'][]

export async function whereaboutsOf(
  tx: Tx,
  settings: AccountingSettings,
  reports: readonly ReportRow[],
): Promise<(report: ReportRow) => Whereabouts> {
  const { companyId } = settings
  const waiting = await approversNow(
    tx,
    settings,
    reports.filter(({ state }) => state === 'submitted'),
  )
  const returns = await returnsOf(
    tx,
    companyId,
    reports.filter(({ state }) => state === 'draft').map(({ id }) => id),
  )
  return ({ id }) => ({ waitingFor: waiting.get(id) ?? [], returned: returns.get(id) ?? null })
}

async function approversNow(
  tx: Tx,
  { companyId, timeZone, secondApproverId }: AccountingSettings,
  reports: readonly ReportRow[],
): Promise<Map<string, string[]>> {
  if (reports.length === 0) return new Map()
  const approvals = await tx
    .select()
    .from(approval)
    .where(
      and(
        eq(approval.companyId, companyId),
        inArray(
          approval.reportId,
          reports.map(({ id }) => id),
        ),
        eq(approval.decision, 'approved'),
      ),
    )
  const colleagues = await colleaguesOf(tx)
  const people = await tx
    .select({ userId: memberView.userId, name: memberView.name })
    .from(memberView)
    .where(eq(memberView.companyId, companyId))
  const nameOf = new Map(people.map(({ userId, name }) => [userId, name]))
  const today = todayIn(timeZone, new Date())
  return new Map(
    reports.map(({ id, ownerId, level, round }) => {
      const other = approvals.find((each) => each.reportId === id && each.round === round && each.level !== level)
      const otherLevelApproverId = other?.actorId ?? null
      const { approvers } = approversOf({ ownerId, level, today, secondApproverId, otherLevelApproverId, colleagues })
      // Someone can stand in for another and be there for themself.
      const ids = [...new Set(approvers.map(({ userId }) => userId))]
      return [id, ids.flatMap((userId) => nameOf.get(userId) ?? [])]
    }),
  )
}

/** Of each of these drafts, the last step, when someone else than the owner took it. */
async function returnsOf(
  tx: Tx,
  companyId: string,
  ids: readonly string[],
): Promise<Map<string, Whereabouts['returned']>> {
  if (ids.length === 0) return new Map()
  const last = await tx
    .selectDistinctOn([reportStep.reportId], {
      reportId: reportStep.reportId,
      action: reportStep.action,
      reason: reportStep.reason,
    })
    .from(reportStep)
    .where(and(eq(reportStep.companyId, companyId), inArray(reportStep.reportId, [...ids])))
    // The order in which a report shows its steps, from the end.
    .orderBy(
      reportStep.reportId,
      desc(reportStep.round),
      sql`${reportStep.fromState} is null`,
      desc(reportStep.at),
      desc(reportStep.id),
    )
  return new Map(
    last.map(({ reportId, action, reason }) => {
      const how = RETURNS.find((each) => each === action)
      return [reportId, how ? { action: how, reason } : null]
    }),
  )
}
