import { type AnyColumn, and, asc, desc, eq, sql } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { stillAllowed } from '../auth/still-allowed.ts'
import type { Tx } from '../db/client.ts'
import { leaverView, memberView, retentionView } from '../db/expense-schema.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { accountingOf } from '../settings/service.ts'

/**
 * How many reports go in one transaction, during which they are locked, and how many transactions one request makes.
 * Whoever waits sees how far it is, and can stop it, only between two requests: so a request makes few of them. It
 * makes more than one because each request checks the password, which a client can do thirty times a minute.
 */
const REPORTS_AT_ONCE = 100
const BATCHES = 3

/** What was erased. `expenses` counts those that lost their texts, or were deleted. */
export type Erased = { reports: number; expenses: number; receipts: number }

/**
 * How much is past its legal period. `others` is what is in no report: expenses, receipts, the files made of them, and
 * the bank accounts and vehicles that are no longer used.
 */
type Due = { reports: number; others: number }

/** What can be erased, how long the company keeps what was submitted, and who has left. */
export async function readRetention(deps: Deps, { companyId }: Member) {
  return withCompany(deps.db, companyId, async (tx) => {
    // The first use of the settings makes them.
    await accountingOf(tx, deps, companyId)
    const { rows } = await tx.execute<{ years: number }>(
      sql`select years from app.retention_rule where company_id = ${companyId}`,
    )
    const due = { ...(await dueIn(tx, companyId)), dueSince: await dueSince(tx, companyId) }
    return { retentionYears: rows[0]?.years ?? null, ...due, leavers: await leaversOf(tx, companyId) }
  })
}

/** The day after the last one on which the oldest of what is due had to be kept. */
async function dueSince(tx: Tx, companyId: string): Promise<string | null> {
  const [oldest] = await tx
    .select({ since: sql<string | null>`(min(${retentionView.until}) + 1)::text` })
    .from(retentionView)
    .where(and(eq(retentionView.companyId, companyId), retentionView.due))
  return oldest?.since ?? null
}

/** Whoever has left, first those with something that nobody has to keep. The others can still ask for their data. */
async function leaversOf(tx: Tx, companyId: string) {
  const { userId, name, email } = memberView
  const erasable = sql<boolean>`${leaverView.userId} is not null`
  const count = (column: AnyColumn) => sql`coalesce(${column}, 0)`.mapWith(Number)
  return tx
    .select({
      ...{ userId, name, email, erasable },
      reports: count(leaverView.reports),
      expenses: count(leaverView.expenses),
      receipts: count(leaverView.receipts),
    })
    .from(memberView)
    .leftJoin(leaverView, and(eq(leaverView.companyId, memberView.companyId), eq(leaverView.userId, userId)))
    .where(and(eq(memberView.companyId, companyId), eq(memberView.active, false)))
    .orderBy(desc(erasable), asc(name), asc(userId))
}

async function dueIn(tx: Tx, companyId: string): Promise<Due> {
  const isReport = sql`${retentionView.kind} = 'report'`
  const [found] = await tx
    .select({
      reports: sql`count(*) filter (where ${isReport})`.mapWith(Number),
      others: sql`count(*) filter (where not ${isReport})`.mapWith(Number),
    })
    .from(retentionView)
    .where(and(eq(retentionView.companyId, companyId), retentionView.due))
  return { reports: found?.reports ?? 0, others: found?.others ?? 0 }
}

/**
 * Takes the receipts and the texts from all that is past its legal period, some reports at a time. `seen` is what the
 * administrator was shown and confirmed: when it is no longer so, nothing goes, and 409 `CHANGED_MEANWHILE` says it.
 * `more` tells that there was too much for one request.
 */
export async function eraseDue(deps: Deps, member: Member, seen: Due): Promise<Erased & { more: boolean }> {
  const erased: Erased = { reports: 0, expenses: 0, receipts: 0 }
  for (let batch = 1; ; batch++) {
    const { gone, more } = await withCompany(deps.db, member.companyId, async (tx) => {
      const due = await lockErasure(tx, member)
      if (batch === 1 && (due.reports !== seen.reports || due.others !== seen.others)) {
        throw new ApiError(409, 'CHANGED_MEANWHILE')
      }
      if (due.reports + due.others === 0) return { gone: { reports: 0, expenses: 0, receipts: 0 }, more: false }
      const gone = await erase(tx, deps, member, null)
      const left = await dueIn(tx, member.companyId)
      return { gone, more: left.reports + left.others > 0 }
    })
    erased.reports += gone.reports
    erased.expenses += gone.expenses
    erased.receipts += gone.receipts
    if (!more || batch === BATCHES) return { ...erased, more }
  }
}

/** Deletes what someone who has left never submitted. */
export async function eraseLeaver(deps: Deps, member: Member, personId: string): Promise<Erased & { more: boolean }> {
  const { companyId } = member
  return withCompany(deps.db, companyId, async (tx) => {
    await lockErasure(tx, member)
    await requireLeft(tx, companyId, personId)
    return { ...(await erase(tx, deps, member, personId)), more: false }
  })
}

/** Refuses for anyone who has not left this company. */
export async function requireLeft(tx: Tx, companyId: string, personId: string): Promise<void> {
  const [person] = await tx
    .select({ active: memberView.active })
    .from(memberView)
    .where(and(eq(memberView.companyId, companyId), eq(memberView.userId, personId)))
  if (!person) throw new ApiError(422, 'UNKNOWN_PERSON')
  if (person.active) throw new ApiError(409, 'PERSON_STILL_ACTIVE')
}

/** Makes the other erasures of the company wait, and returns what is due once this one's turn has come. */
async function lockErasure(tx: Tx, member: Member): Promise<Due> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`reimbear.erasure:${member.companyId}`}, 0))`)
  await stillAllowed(tx, member, 'settings.manage')
  return dueIn(tx, member.companyId)
}

/** The database decides what goes, and this says that it went. */
async function erase(tx: Tx, deps: Deps, { companyId, userId }: Member, personId: string | null): Promise<Erased> {
  const { rows } = await tx.execute<Erased>(
    sql`select reports, expenses, receipts from app.erase(${companyId}::uuid, ${personId}::uuid, ${REPORTS_AT_ONCE})`,
  )
  const [erased] = rows
  if (!erased) throw new Error('The erasure answered nothing')
  await deps.audit.recordEvent(tx, {
    companyId,
    actorId: userId,
    action: 'privacy.erased',
    ...(personId !== null && { targetId: personId }),
    data: erased,
  })
  return erased
}
