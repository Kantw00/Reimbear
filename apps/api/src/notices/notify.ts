import type { Role } from '@reimbear/core'
import { and, eq, inArray } from 'drizzle-orm'
import type { Tx } from '../db/client.ts'
import { memberView, noticePreference, notice as noticeTable, report } from '../db/expense-schema.ts'
import type { Deps } from '../deps.ts'
import type { Locale } from '../jobs/email.ts'
import { emailValues } from './email-values.ts'
import { emailOf, isEmailed, type NoticeKind } from './kinds.ts'

export type { NoticeKind } from './kinds.ts'

/** An email of a notice that was not written with it: whom it is for, and the report that it is about. */
export type HeldEmail = { userId: string; kind: NoticeKind; reportId: string }

type Reader = { userId: string; email: string; locale: Locale; roles: Role[] }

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
 * With `isRepeated`, whoever had a notice of this kind about this report gets another one, and no second email. With
 * `hold`, the emails are not written but added to it: whoever sends several expenses at once gives them all to
 * `sendHeld`, once each change is committed.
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
    isRepeated?: boolean
    hold?: HeldEmail[] | undefined
  },
): Promise<void> {
  const { companyId, kind, to, actorId, reportId = null, includeActor = false } = notice
  const named = to.filter((userId) => includeActor || userId !== actorId)
  if (named.length === 0) return
  const about = reportId === null ? undefined : await reportOf(tx, companyId, reportId)
  // What was taken back is not paid: its amount is negative, and is part of a payment for other reports.
  if (kind === 'report-reimbursed' && about?.reversesId) return
  const data = { ...notice.data, ...(about?.single && { single: 'true' }) }
  const people = await peopleToTell(tx, companyId, kind, named)
  if (people.length === 0) return
  const told =
    notice.isRepeated && reportId !== null ? await toldBefore(tx, { companyId, kind, reportId }, named) : new Set()
  await tx.insert(noticeTable).values(people.map(({ userId }) => ({ companyId, userId, kind, reportId, data })))

  const readers = people.filter(({ userId, choice }) => isEmailed(kind, choice) && !told.has(userId))
  if (notice.hold && reportId !== null) {
    notice.hold.push(...readers.map(({ userId }) => ({ userId, kind, reportId })))
    return
  }
  await queueEmails(tx, deps, { companyId, kind, actorId, reportId, data }, readers)
}

/**
 * Writes the emails that were held back while expenses were sent on their own, one after the other: one for each person
 * and kind. It is the usual one about a single expense, and says how many there are when there are several.
 */
export async function sendHeld(
  tx: Tx,
  deps: Deps,
  { companyId, actorId }: { companyId: string; actorId: string },
  held: readonly HeldEmail[],
): Promise<void> {
  for (const [kind, ofKind] of Map.groupBy(held, (each) => each.kind)) {
    const reportsOf = Map.groupBy(ofKind, ({ userId }) => userId)
    // Asked again: they may have left, or switched the email off, since the first expense was sent.
    for (const reader of await peopleToTell(tx, companyId, kind, [...reportsOf.keys()])) {
      const about = reportsOf.get(reader.userId) ?? []
      const [first] = about
      if (!first || !isEmailed(kind, reader.choice)) continue
      const isOne = about.length === 1
      const data = { single: 'true', ...(!isOne && { count: String(about.length) }) }
      const told = { companyId, kind, actorId, reportId: isOne ? first.reportId : null, data }
      await queueEmails(tx, deps, told, [reader])
    }
  }
}

async function queueEmails(
  tx: Tx,
  deps: Deps,
  told: Parameters<typeof emailValues>[2],
  readers: readonly Reader[],
): Promise<void> {
  if (readers.length === 0) return
  const { companyId, kind, data } = told
  const valuesFor = await emailValues(tx, deps.config.publicUrl.origin, told)
  const template = emailOf(kind, data)
  for (const reader of readers) {
    const { email: to, locale } = reader
    await deps.outbox.queueEmail(tx, { to, locale, template, data: valuesFor(reader), companyId })
  }
}

/** Which of these people had a notice of this kind about this report. */
async function toldBefore(
  tx: Tx,
  { companyId, kind, reportId }: { companyId: string; kind: NoticeKind; reportId: string },
  userIds: readonly string[],
): Promise<Set<string>> {
  const { companyId: company, userId, kind: ofKind, reportId: report } = noticeTable
  const rows = await tx
    .selectDistinct({ userId })
    .from(noticeTable)
    .where(and(eq(company, companyId), inArray(userId, [...userIds]), eq(ofKind, kind), eq(report, reportId)))
  return new Set(rows.map((row) => row.userId))
}

/** The active members among these people, with what each chose for the emails of this kind. */
async function peopleToTell(tx: Tx, companyId: string, kind: NoticeKind, named: readonly string[]) {
  return tx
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
    .where(and(eq(memberView.companyId, companyId), memberView.active, inArray(memberView.userId, [...named])))
    .orderBy(memberView.userId)
}

async function reportOf(tx: Tx, companyId: string, reportId: string) {
  const [found] = await tx
    .select({ single: report.single, reversesId: report.reversesId })
    .from(report)
    .where(and(eq(report.companyId, companyId), eq(report.id, reportId)))
  return found
}
