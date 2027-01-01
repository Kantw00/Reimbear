import { formatAmount, localeOf, type Role } from '@reimbear/core'
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { paymentBatch } from '../db/accounting-schema.ts'
import type { Tx } from '../db/client.ts'
import { approval, expense, memberView, report, reportStep, reportSubmission } from '../db/expense-schema.ts'
import type { Locale } from '../jobs/email.ts'
import { valuesNeededBy } from '../jobs/render.ts'
import { taxName } from '../jobs/tax-name.ts'
import { companyOf } from '../settings/starter.ts'
import { emailOf, type NoticeKind, pageOf } from './kinds.ts'
import { titlesOfNumbers } from './titles.ts'

type Told = {
  companyId: string
  kind: NoticeKind
  actorId: string | null
  reportId: string | null
  data: Record<string, string>
}

type StepAction = (typeof reportStep.$inferSelect)['action']

/** The steps whose reason a kind repeats. */
const REASON_FROM: Partial<Record<NoticeKind, StepAction[]>> = {
  'report-returned': ['refuse', 'ask-correction', 'return'],
  'report-reversed': ['reverse'],
}

/**
 * Reads what the email of a notice says, as it stands in `tx`, and returns the values of its template for a reader.
 * That function throws when one is missing: an email that cannot be written would otherwise be lost once the change is
 * committed. Only what the template names leaves the transaction.
 */
export async function emailValues(
  tx: Tx,
  origin: string,
  told: Told,
): Promise<(reader: { userId: string; locale: Locale; roles: readonly Role[] }) => Record<string, string>> {
  const { companyId, kind, reportId, data } = told
  const needed = valuesNeededBy(emailOf(kind, data))
  const actorName = needed.includes('actorName') ? await nameOf(tx, companyId, told.actorId) : undefined
  const about = reportId === null ? undefined : await reportValues(tx, companyId, reportId)
  const batch = data.batchId === undefined ? undefined : await batchValues(tx, companyId, data.batchId)
  const titles =
    needed.includes('titles') && data.numbers !== undefined
      ? await titlesOfNumbers(tx, companyId, data.numbers)
      : undefined
  const reason = needed.includes('reason') ? (batch?.reason ?? (await reasonOf(tx, told))) : undefined

  const country = needed.includes('amount') || needed.includes('tax') ? (await companyOf(tx, companyId)).country : null

  return ({ userId, locale, roles }) => {
    const shown = about?.shownTo(userId)
    // What a payment comes to, or else what its report says.
    const [total, currency] =
      data.amount === undefined ? [shown?.total, about?.currency] : [Number(data.amount), data.currency]
    const values: Record<string, string | undefined> = {
      actorName,
      ownerName: about?.ownerName,
      title: shown?.title,
      amount:
        total !== undefined && currency !== undefined
          ? formatAmount(total, currency, localeOf(locale, country))
          : undefined,
      numbers: data.numbers,
      count: data.count,
      titles,
      reason,
      batchNumber: batch?.number,
      percent: data.percent,
      tax: country === null ? undefined : taxName(locale, country),
      link: linkOf(origin, told, roles),
    }
    return Object.fromEntries(
      needed.map((name) => {
        const value = values[name]
        if (value === undefined) throw new Error(`The email of the notice ${kind} needs ${name}`)
        return [name, value]
      }),
    )
  }
}

function linkOf(origin: string, { companyId, kind, reportId, data }: Told, roles: readonly Role[]): string | undefined {
  const page = pageOf(kind, data, roles)
  if (page === 'report' && reportId === null) return undefined
  const link = new URL(page === 'report' ? `/reports/${reportId}` : page, origin)
  link.searchParams.set('company', companyId)
  return link.href
}

async function nameOf(tx: Tx, companyId: string, userId: string | null): Promise<string | undefined> {
  if (userId === null) return undefined
  const [person] = await tx
    .select({ name: memberView.name })
    .from(memberView)
    .where(and(eq(memberView.companyId, companyId), eq(memberView.userId, userId)))
  return person?.name
}

type Shown = { title: string; total?: number }

/** What an email says of a report, and its title and total as a person may know them. */
async function reportValues(
  tx: Tx,
  companyId: string,
  reportId: string,
): Promise<{ ownerName: string; currency: string; shownTo: (userId: string) => Shown } | undefined> {
  const [found] = await tx
    .select({
      number: report.number,
      ownerId: report.ownerId,
      state: report.state,
      title: report.title,
      currency: report.currency,
      total: report.total,
      ownerName: memberView.name,
    })
    .from(report)
    .innerJoin(memberView, and(eq(memberView.companyId, report.companyId), eq(memberView.userId, report.ownerId)))
    .where(and(eq(report.companyId, companyId), eq(report.id, reportId)))
  if (!found) return undefined
  // A draft has no total yet, or none any more.
  const { number, ownerId, ownerName, currency, title } = found
  const now = { title, total: found.total ?? (await sumOfExpenses(tx, companyId, reportId)) }
  const sentTo = found.state === 'draft' ? await sentRounds(tx, companyId, reportId) : undefined
  return {
    ownerName,
    currency,
    // The number tells nothing of a draft that was never sent.
    shownTo: (userId) => (sentTo && userId !== ownerId ? { title: `#${number}`, ...sentTo(userId) } : now),
  }
}

/**
 * Returns the title and the total of a report as it was sent, in the last round that a person decided on, or in the
 * last one of all for whoever decided on none.
 */
async function sentRounds(
  tx: Tx,
  companyId: string,
  reportId: string,
): Promise<(userId: string) => Partial<Shown> | undefined> {
  const rounds = await tx
    .select({
      round: reportSubmission.round,
      title: sql<string | null>`${reportSubmission.content} ->> 'title'`,
      total: reportSubmission.total,
    })
    .from(reportSubmission)
    .where(and(eq(reportSubmission.companyId, companyId), eq(reportSubmission.reportId, reportId)))
    .orderBy(reportSubmission.round)
  const decisions = await tx
    .select({ actorId: approval.actorId, round: approval.round })
    .from(approval)
    .where(and(eq(approval.companyId, companyId), eq(approval.reportId, reportId)))
    .orderBy(approval.round)
  return (userId) => {
    const decided = decisions.findLast(({ actorId }) => actorId === userId)
    const sent = decided ? rounds.find(({ round }) => round === decided.round) : rounds.at(-1)
    return sent && { ...(sent.title !== null && { title: sent.title }), total: sent.total }
  }
}

async function sumOfExpenses(tx: Tx, companyId: string, reportId: string): Promise<number> {
  const [sum] = await tx
    .select({ total: sql`coalesce(sum(${expense.companyAmount}), 0)`.mapWith(Number) })
    .from(expense)
    .where(and(eq(expense.companyId, companyId), eq(expense.reportId, reportId)))
  return sum?.total ?? 0
}

/** Why the report came back or was reversed, from its latest step that says so. */
async function reasonOf(tx: Tx, { companyId, kind, reportId }: Told): Promise<string | undefined> {
  const actions = REASON_FROM[kind]
  if (!actions || reportId === null) return undefined
  // A reversal is a report of its own, and the step can be on either of the two.
  const either = alias(report, 'either')
  const [step] = await tx
    .select({ reason: reportStep.reason })
    .from(reportStep)
    .innerJoin(either, and(eq(either.companyId, reportStep.companyId), eq(either.id, reportStep.reportId)))
    .where(
      and(
        eq(reportStep.companyId, companyId),
        or(eq(either.id, reportId), eq(either.reversesId, reportId)),
        inArray(reportStep.action, actions),
      ),
    )
    .orderBy(desc(reportStep.at))
    .limit(1)
  return step?.reason ?? undefined
}

async function batchValues(tx: Tx, companyId: string, batchId: string) {
  const [batch] = await tx
    .select({ number: paymentBatch.number, reason: paymentBatch.cancelReason })
    .from(paymentBatch)
    .where(and(eq(paymentBatch.companyId, companyId), eq(paymentBatch.id, batchId)))
  return batch && { number: String(batch.number), reason: batch.reason ?? undefined }
}
