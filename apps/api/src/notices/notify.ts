import { and, eq, inArray } from 'drizzle-orm'
import type { Tx } from '../db/client.ts'
import { memberView, noticePreference, notice as noticeTable, report } from '../db/expense-schema.ts'
import type { Deps } from '../deps.ts'
import { emailValues } from './email-values.ts'
import { emailOf, isEmailed, type NoticeKind } from './kinds.ts'

export type { NoticeKind } from './kinds.ts'

/**
 * Tells people of the company that something happened, in the transaction of the change: a notice each, and an email in
 * their language, unless they switched it off for this kind. Whoever acted is left out, unless `includeActor`, and so
 * is whoever is no longer an active member.
 *
 * Call it once the change is written, because the emails say what `tx` then reads: the title and the amount of the
 * report `reportId`, the name of the actor, and the reason in the latest step of the report. A kind whose email needs
 * one that is missing is refused. Of a draft, only its owner is told the title that it has now: the others are told the
 * one of the round that they decided on, and its amount.
 *
 * `data` holds ids and nothing that names a person or a purchase. `batch-cancelled` takes `batchId`, and
 * `report-returned` takes `approved` for those who had approved the report. `reading-budget` takes `percent`, which is
 * 80 or 100. `bank-account-changed` takes `again` when it is the older account that is paid again. `comment-added`
 * takes `expenseId` when the comment is about one expense of the report: the notice then says which, and the email says
 * that it is about an expense. `reportId` of `report-reversed` is the report that was reversed. `report-reimbursed` is
 * about one payment: about its report, or, when it has several, without `reportId` and with their `numbers`, and the
 * `amount` and `currency` that they come to. Nobody is told that a reversal was reimbursed. The kinds of bank accounts
 * take `accountId`, and `company` for the account of the company.
 *
 * A notice about an expense that was sent on its own holds `single`, whether the caller says it or not, and its email
 * calls it an expense.
 *
 * The kinds of bank accounts take `accountId`, and `company` for the account of the company. `bank-account-entered`
 * takes `replaces` for the administrators, who are told when it would take the place of an account that is paid.
 *
 * The caller ends with `outbox.dispatchSoon()` after its transaction.
 */
export async function notify(
  tx: Tx,
  deps: Deps,
  notice: {
    companyId: string
    kind: NoticeKind
    to: readonly string[]
    actorId: string | null
    reportId?: string
    data?: Record<string, string>
    includeActor?: boolean
  },
): Promise<void> {
  const { companyId, kind, to, actorId, reportId = null, includeActor = false } = notice
  const named = to.filter((userId) => includeActor || userId !== actorId)
  if (named.length === 0) return
  const about = reportId === null ? undefined : await reportOf(tx, companyId, reportId)
  // What was taken back is not paid: its amount is negative, and is part of a payment for other reports.
  if (kind === 'report-reimbursed' && about?.reversesId) return
  const data = { ...notice.data, ...(about?.single && { single: 'true' }) }
  const people = await tx
    .select({
      userId: memberView.userId,
      email: memberView.email,
      locale: memberView.locale,
      roles: memberView.roles,
      choice: noticePreference.email,
    })
    .from(memberView)
    .leftJoin(
      noticePreference,
      and(
        eq(noticePreference.companyId, memberView.companyId),
        eq(noticePreference.userId, memberView.userId),
        eq(noticePreference.kind, kind),
      ),
    )
    .where(and(eq(memberView.companyId, companyId), memberView.active, inArray(memberView.userId, named)))
    .orderBy(memberView.userId)
  if (people.length === 0) return
  await tx.insert(noticeTable).values(people.map(({ userId }) => ({ companyId, userId, kind, reportId, data })))

  const readers = people.filter(({ choice }) => isEmailed(kind, choice))
  if (readers.length === 0) return
  const valuesFor = await emailValues(tx, deps.config.publicUrl.origin, { companyId, kind, actorId, reportId, data })
  const template = emailOf(kind, data)
  for (const reader of readers) {
    const { email: to, locale } = reader
    await deps.outbox.queueEmail(tx, { to, locale, template, data: valuesFor(reader), companyId })
  }
}

async function reportOf(tx: Tx, companyId: string, reportId: string) {
  const [found] = await tx
    .select({ single: report.single, reversesId: report.reversesId })
    .from(report)
    .where(and(eq(report.companyId, companyId), eq(report.id, reportId)))
  return found
}
