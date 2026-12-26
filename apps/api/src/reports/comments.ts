import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import type { RateLimitRule } from '../auth/rate-limit.ts'
import { type Created, notFound } from '../business/ids.ts'
import type { Tx } from '../db/client.ts'
import {
  approval,
  expense,
  memberView,
  type ReportCommentRow,
  type ReportRow,
  reportComment,
} from '../db/expense-schema.ts'
import { lockReports } from '../db/locks.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { noteOf } from '../mileage/texts.ts'
import { notify } from '../notices/notify.ts'
import type { Named } from '../people/service.ts'
import { canReadReport } from './access.ts'

type AddedComment = Pick<ReportCommentRow, 'id' | 'body' | 'expenseId' | 'createdAt'> & { by: Named }

/** Each one can send emails. */
const PER_PERSON: RateLimitRule = { name: 'report-comment', max: 60, windowSeconds: 3600 }
const MOST_ON_ONE_REPORT = 500

/**
 * Adds a comment on a report that the member may read as it is now, or on one of its expenses. One whose `id` was made
 * by the page is written once, however often it is sent.
 */
export async function addComment(
  deps: Deps,
  member: Member,
  reportId: string,
  { id, body, expenseId }: { id?: string; body: string; expenseId?: string },
): Promise<{ created: Created; comment: AddedComment }> {
  const { companyId, userId } = member
  const text = noteOf(body)
  const { allowed, retryAfter } = await deps.limiter.hit(PER_PERSON, userId)
  if (!allowed) throw new ApiError(429, 'RATE_LIMITED', { retryAfter })

  const added = await withCompany(deps.db, companyId, async (tx) => {
    // The lock keeps the report where it is: a comment belongs to the round in which it is written.
    const [row] = await lockReports(tx, [reportId])
    if (!row || !(await canReadReport(tx, deps, member, row))) throw notFound()
    const known = id === undefined ? undefined : await commentWith(tx, companyId, id)
    if (known) {
      const isSame = known.reportId === row.id && known.authorId === userId && known.body === text
      if (!isSame) throw new ApiError(409, 'ID_ALREADY_USED')
      return { created: 'existing' as const, comment: { ...known, by: await authorOf(tx, member) } }
    }
    // On one whose texts were erased, a new text would be left behind.
    if (row.state === 'reimbursed' || row.erasedAt !== null) throw new ApiError(409, 'COMMENTS_CLOSED')
    // Whoever opens the report is given them all. The lock on it lets no other in between.
    const ofReport = and(eq(reportComment.companyId, companyId), eq(reportComment.reportId, row.id))
    if ((await tx.$count(reportComment, ofReport)) >= MOST_ON_ONE_REPORT) throw new ApiError(409, 'COMMENTS_FULL')
    const about = await expenseIn(tx, row, expenseId)
    const [comment] = await tx
      .insert(reportComment)
      .values({
        ...(id !== undefined && { id }),
        companyId,
        reportId: row.id,
        expenseId: about,
        authorId: userId,
        body: text,
        // Not the start of the transaction, which may have waited while the report was sent back.
        createdAt: sql`clock_timestamp()` as unknown as Date,
      })
      .onConflictDoNothing()
      .returning()
    // Someone used the id on another report at the same moment.
    if (!comment) throw new ApiError(409, 'ID_ALREADY_USED')
    await notify(tx, deps, {
      companyId,
      kind: 'comment-added',
      to: await concernedBy(tx, deps, row),
      actorId: userId,
      reportId: row.id,
      data: about === null ? {} : { expenseId: about },
    })
    return { created: 'created' as const, comment: { ...comment, by: await authorOf(tx, member) } }
  })
  deps.outbox.dispatchSoon()
  return added
}

async function commentWith(tx: Tx, companyId: string, id: string): Promise<ReportCommentRow | undefined> {
  const [found] = await tx
    .select()
    .from(reportComment)
    .where(and(eq(reportComment.companyId, companyId), eq(reportComment.id, id)))
  return found
}

async function authorOf(tx: Tx, { companyId, userId }: Member): Promise<Named> {
  const [author] = await tx
    .select({ userId: memberView.userId, name: memberView.name })
    .from(memberView)
    .where(and(eq(memberView.companyId, companyId), eq(memberView.userId, userId)))
  if (!author) throw new Error('The author of the comment was not found')
  return author
}

/** The expense that a comment is about. In a single report it is always the one that was sent: there is no report. */
async function expenseIn(tx: Tx, { companyId, id, single }: ReportRow, expenseId?: string): Promise<string | null> {
  if (expenseId === undefined && !single) return null
  const [found] = await tx
    .select({ id: expense.id })
    .from(expense)
    .where(
      and(
        eq(expense.companyId, companyId),
        eq(expense.reportId, id),
        expenseId === undefined ? undefined : eq(expense.id, expenseId),
      ),
    )
  if (!found && expenseId !== undefined) throw new ApiError(422, 'UNKNOWN_EXPENSE')
  return found?.id ?? null
}

/** The owner, whoever decided on the report and whoever wrote about it, if they may read it as it is now. */
async function concernedBy(tx: Tx, deps: Deps, row: ReportRow): Promise<string[]> {
  const { companyId, id, ownerId } = row
  const deciders = await tx
    .selectDistinct({ userId: approval.actorId })
    .from(approval)
    .where(and(eq(approval.companyId, companyId), eq(approval.reportId, id)))
  const authors = await tx
    .selectDistinct({ userId: reportComment.authorId })
    .from(reportComment)
    .where(and(eq(reportComment.companyId, companyId), eq(reportComment.reportId, id)))
  const named = [...new Set([ownerId, ...[...deciders, ...authors].map(({ userId }) => userId)])]
  const people = await tx
    .select({ userId: memberView.userId, memberId: memberView.memberId, roles: memberView.roles })
    .from(memberView)
    .where(and(eq(memberView.companyId, companyId), eq(memberView.active, true), inArray(memberView.userId, named)))
    .orderBy(asc(memberView.userId))
  const readers: string[] = []
  for (const person of people) {
    if (await canReadReport(tx, deps, { ...person, companyId, sessionId: '' }, row)) readers.push(person.userId)
  }
  return readers
}
