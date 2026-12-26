import { approversOf, type Country, TIME_ZONES, todayIn } from '@reimbear/core'
import { and, eq, gt, isNull, lt, ne, notExists, sql } from 'drizzle-orm'
import type { PeriodicTask } from '../background.ts'
import { authCompany } from '../db/auth-schema.ts'
import type { Tx } from '../db/client.ts'
import { approval, expense, notice, report } from '../db/expense-schema.ts'
import { colleaguesOf } from '../db/people.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { tellNewDeciders } from '../people/bank-accounts.ts'
import type { AccountingSettings } from '../reports/shapes.ts'
import { accountingOf } from '../settings/service.ts'
import { type NoticeKind, notify } from './notify.ts'

const EVERY_SECONDS = 3_600
const DAY_MS = 86_400_000

/** How long a report waits for a decision before it is recalled, and an expense for a report. */
const APPROVAL_WORKING_DAYS = 3
const EXPENSE_DAYS = 30

/**
 * How long a notice is kept. What has waited for longer than this is not recalled any more: the notice that says that it
 * was recalled may be gone.
 */
const KEPT_DAYS = 180

/** What reminds people of a report or an expense that waits. */
export function reminderTasks(deps: Deps): PeriodicTask[] {
  return [{ name: 'notices:reminders', everySeconds: EVERY_SECONDS, run: () => remind(deps) }]
}

/**
 * Goes through every company once: recalls what waits, each thing once, and deletes the notices that are too old. A
 * company that fails does not hold up the others, and the first failure is thrown at the end.
 */
export async function remind(deps: Deps, now = new Date()): Promise<void> {
  const companies = await deps.authDb.select({ id: authCompany.id }).from(authCompany).orderBy(authCompany.id)
  const failures: unknown[] = []
  for (const { id } of companies) {
    try {
      await withCompany(deps.db, id, (tx) => remindCompany(tx, deps, id, now))
    } catch (error) {
      failures.push(error)
    }
  }
  deps.outbox.dispatchSoon()
  if (failures.length > 0) throw failures[0]
}

async function remindCompany(tx: Tx, deps: Deps, companyId: string, now: Date): Promise<void> {
  // Another server may be going through this company at the same moment, and what it writes cannot be seen yet.
  const lock = await tx.execute<{ taken: boolean }>(
    sql`select pg_try_advisory_xact_lock(hashtextextended(${`reimbear.reminders:${companyId}`}, 0)) as taken`,
  )
  if (!lock.rows[0]?.taken) return
  const settings = await accountingOf(tx, deps, companyId)
  await recallReports(tx, deps, settings, now)
  await recallExpenses(tx, deps, settings, now)
  await tellNewDeciders(tx, deps, companyId)
  await tx.delete(notice).where(and(eq(notice.companyId, companyId), lt(notice.createdAt, daysBefore(now, KEPT_DAYS))))
}

/** Tells those who can approve a report that it has waited for three working days, once in each round. */
async function recallReports(tx: Tx, deps: Deps, settings: AccountingSettings, now: Date): Promise<void> {
  const { companyId, country, secondApproverId } = settings
  const waiting = await tx
    .select({
      id: report.id,
      ownerId: report.ownerId,
      round: report.round,
      level: report.level,
      submittedAt: report.submittedAt,
      firstApproverId: approval.actorId,
      firstApprovedAt: approval.decidedAt,
    })
    .from(report)
    .leftJoin(
      approval,
      and(
        eq(approval.companyId, report.companyId),
        eq(approval.reportId, report.id),
        eq(approval.round, report.round),
        eq(approval.level, 1),
        // At the first level there is no such row: the decision would have moved the report.
        eq(approval.decision, 'approved'),
      ),
    )
    .where(
      and(
        eq(report.companyId, companyId),
        eq(report.state, 'submitted'),
        gt(report.submittedAt, daysBefore(now, KEPT_DAYS)),
        notRecalled(
          tx,
          companyId,
          'approval-waiting',
          sql`${notice.reportId} = ${report.id} and ${notice.data} ->> 'round' = ${report.round}::text`,
        ),
      ),
    )
    .orderBy(report.submittedAt, report.id)
  const due = waiting.filter(({ submittedAt, firstApprovedAt }) => {
    const since = firstApprovedAt ?? submittedAt
    return since !== null && workingDaysAfter(since, APPROVAL_WORKING_DAYS, country) <= now
  })
  if (due.length === 0) return

  const colleagues = await colleaguesOf(tx)
  const today = todayIn(country, now)
  for (const { id, ownerId, round, level, firstApproverId } of due) {
    const { approvers } = approversOf({
      ownerId,
      level,
      today,
      secondApproverId,
      otherLevelApproverId: firstApproverId,
      colleagues,
    })
    await notify(tx, deps, {
      companyId,
      kind: 'approval-waiting',
      to: approvers.map(({ userId }) => userId),
      actorId: null,
      reportId: id,
      data: { round: String(round) },
    })
  }
}

/**
 * Tells people that expenses of theirs have been in no report for 30 days, each expense once. Whole days are counted, so
 * that the expenses of one day are recalled by one notice, whose `expenseIds` are separated by spaces.
 */
async function recallExpenses(tx: Tx, deps: Deps, settings: AccountingSettings, now: Date): Promise<void> {
  const { companyId, country } = settings
  const waiting = await tx
    .select({ id: expense.id, ownerId: expense.ownerId })
    .from(expense)
    .where(
      and(
        eq(expense.companyId, companyId),
        isNull(expense.reportId),
        isNull(expense.withdrawnAt),
        ne(expense.kind, 'reversal'),
        // Nothing keeps when an expense left a report, but that was a change of the expense, and moved this time.
        gt(expense.updatedAt, daysBefore(now, KEPT_DAYS)),
        sql`(${expense.updatedAt} at time zone ${TIME_ZONES[country]})::date
          <= ${todayIn(country, now)}::date - ${EXPENSE_DAYS}::integer`,
        notRecalled(
          tx,
          companyId,
          'expense-waiting',
          sql`${notice.userId} = ${expense.ownerId}
            and ${expense.id}::text = any (string_to_array(${notice.data} ->> 'expenseIds', ' '))`,
        ),
      ),
    )
    .orderBy(expense.ownerId, expense.id)
  for (const [ownerId, expenses] of Map.groupBy(waiting, (row) => row.ownerId)) {
    await notify(tx, deps, {
      companyId,
      kind: 'expense-waiting',
      to: [ownerId],
      actorId: null,
      data: { expenseIds: expenses.map(({ id }) => id).join(' ') },
    })
  }
}

/** Whether no notice of a kind is about what `isAbout` compares it with. */
function notRecalled(tx: Tx, companyId: string, kind: NoticeKind, isAbout: ReturnType<typeof sql>) {
  return notExists(
    tx
      .select({ id: notice.id })
      .from(notice)
      .where(and(eq(notice.companyId, companyId), eq(notice.kind, kind), isAbout)),
  )
}

function daysBefore(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS)
}

/**
 * The same time of day, a number of working days later. Monday to Friday are working days, in the time zone of the
 * country. Public holidays are not known, and count as any other day.
 */
export function workingDaysAfter(from: Date, days: number, country: Country): Date {
  let moment = from
  for (let passed = 0; passed < days; ) {
    moment = new Date(moment.getTime() + DAY_MS)
    const weekday = new Date(todayIn(country, moment)).getUTCDay()
    if (weekday !== 0 && weekday !== 6) passed++
  }
  return moment
}
