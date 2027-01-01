import { and, eq } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { stillAllowed } from '../auth/still-allowed.ts'
import { notFound, versionGuard } from '../business/ids.ts'
import type { Tx } from '../db/client.ts'
import { expense, type ReportRow, ruleFinding } from '../db/expense-schema.ts'
import { lockReports } from '../db/locks.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { wasNotChecked } from '../policy/answers.ts'
import { approvalsOf, approversFor, mayKnowOf } from '../reports/access.ts'
import { moveReport } from '../reports/engine.ts'

/** What an approver decides on a report. */
export type Decision = 'approve' | 'refuse' | 'ask-correction'

/** A report as the person saw it. */
export type Seen = { id: string; version: number }

export type Decided = Pick<ReportRow, 'id' | 'state' | 'level' | 'version'>

/** Why a report was not approved with the others. */
export const BULK_REFUSALS = ['NOT_YOURS_TO_APPROVE', 'CHANGED_MEANWHILE', 'ALREADY_DECIDED', 'OPEN_IT_FIRST'] as const
export type BulkRefusal = (typeof BULK_REFUSALS)[number]

/** Decides on one report, which the person has opened. */
export async function decide(
  deps: Deps,
  member: Member,
  seen: Seen,
  action: Decision,
  reason: string | undefined,
): Promise<Decided> {
  const { id, state, level, version } = await decideOnce(deps, member, seen, { action, ...(reason && { reason }) })
  return { id, state, level, version }
}

/**
 * Approves reports from the list, each in its own transaction: one that is refused holds up no other. The code says why,
 * and is null for one that is approved now.
 */
export async function approveTogether(
  deps: Deps,
  member: Member,
  reports: readonly Seen[],
): Promise<{ id: string; code: BulkRefusal | null }[]> {
  const results: { id: string; code: BulkRefusal | null }[] = []
  for (const seen of reports) {
    try {
      await decideOnce(deps, member, seen, { action: 'approve', unopened: true })
      results.push({ id: seen.id, code: null })
    } catch (error) {
      results.push({ id: seen.id, code: bulkRefusal(error) })
    }
  }
  return results
}

function bulkRefusal(error: unknown): BulkRefusal {
  if (!(error instanceof ApiError)) throw error
  // A right that is taken away between two reports leaves the first ones approved, and the answer says which.
  if (error.code === 'NOT_FOUND' || error.code === 'FORBIDDEN') return 'NOT_YOURS_TO_APPROVE'
  const code = BULK_REFUSALS.find((each) => each === error.code)
  if (!code) throw error
  return code
}

async function decideOnce(
  deps: Deps,
  member: Member,
  { id, version }: Seen,
  { unopened = false, ...decision }: { action: Decision; reason?: string; unopened?: boolean },
): Promise<ReportRow> {
  const { companyId, userId } = member
  const after = await withCompany(deps.db, companyId, async (tx) => {
    const [row] = await lockReports(tx, [id])
    await stillAllowed(tx, member, 'report.approve')
    if (!row) throw notFound()
    const own = (await approversFor(tx, deps, row)).approvers.find((each) => each.userId === userId)
    if (!own) throw (await comesTooLate(tx, deps, row, userId, version)) ? alreadyDecided() : notFound()
    versionGuard(version, row.version)
    if (unopened && (await hasToBeOpened(tx, row))) throw new ApiError(409, 'OPEN_IT_FIRST')
    const by = { as: 'approver', userId, actingFor: own.actingFor } as const
    return moveReport(tx, deps, { companyId, reportId: id, by, version, ...decision })
  })
  deps.outbox.dispatchSoon()
  return after
}

function alreadyDecided(): ApiError {
  return new ApiError(409, 'ALREADY_DECIDED')
}

/**
 * Whether someone who cannot decide on a report is told that it is decided already, and not that there is none: they
 * know of it anyway, or it waited for them too when they saw it, and someone was faster. That someone can be themself,
 * when the first answer was lost on its way.
 */
async function comesTooLate(tx: Tx, deps: Deps, row: ReportRow, userId: string, seen: number): Promise<boolean> {
  if (row.state !== 'submitted' && (await mayKnowOf(tx, row, userId))) return true
  const decisions = await approvalsOf(tx, row)
  // The first of two approvers still reads the report while it waits for the second one.
  if (decisions.some((each) => each.round === row.round && each.actorId === userId)) return true
  if (seen >= row.version) return false
  const decided = decisions.at(-1)
  // A decision that gave the report back to its owner ended its round.
  const round = row.state === 'draft' ? row.round - 1 : row.round
  if (decided?.round !== round) return false
  const { approvers } = await approversFor(tx, deps, { ...row, state: 'submitted', round, level: decided.level })
  return approvers.some((each) => each.userId === userId)
}

/** Whether anything was found when the report was submitted, or not checked. Nothing is calculated again. */
async function hasToBeOpened(tx: Tx, { companyId, id, round }: ReportRow): Promise<boolean> {
  const found = await tx
    .select({ id: ruleFinding.id })
    .from(ruleFinding)
    .innerJoin(expense, and(eq(expense.companyId, ruleFinding.companyId), eq(expense.id, ruleFinding.expenseId)))
    .where(
      and(
        eq(expense.companyId, companyId),
        eq(expense.reportId, id),
        eq(ruleFinding.reportId, id),
        eq(ruleFinding.round, round),
      ),
    )
    .limit(1)
  if (found.length > 0) return true
  const unchecked = await tx
    .select({ id: expense.id })
    .from(expense)
    .where(and(eq(expense.companyId, companyId), eq(expense.reportId, id), wasNotChecked))
    .limit(1)
  return unchecked.length > 0
}
