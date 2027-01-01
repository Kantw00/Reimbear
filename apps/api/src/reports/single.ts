import { randomUUID } from 'node:crypto'
import { and, inArray } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import type { Member } from '../auth/guard.ts'
import { memberOf, versionGuard } from '../business/ids.ts'
import type { Tx } from '../db/client.ts'
import { expense } from '../db/expense-schema.ts'
import { lockExpenses, lockReports } from '../db/locks.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { errorCode } from '../error-code.ts'
import { ApiError, limitReached } from '../errors.ts'
import { sameCase } from '../expenses/content.ts'
import { isOwn, ownExpense } from '../expenses/view.ts'
import { uuid } from '../id-schema.ts'
import { byDay } from '../mileage/submitted.ts'
import { type HeldEmail, sendHeld } from '../notices/notify.ts'
import { answer, closed, listOf, nullable, text } from '../settings/schemas.ts'
import { insertDraft, moveExpenses } from './drafts.ts'
import { countSending } from './limits.ts'
import { blocking, explanations, version } from './schemas.ts'
import type { Finding } from './shapes.ts'
import { checkNamed, type Explained, type Explanation, explainedBy, prepare, send, titleOf } from './submit.ts'

/** Why an expense was not sent on its own. */
const SINGLE_REFUSALS = [
  'EXPENSES_INCOMPLETE',
  'UNCONFIRMED_FIELDS',
  'RULE_BLOCKS',
  'EXPENSE_IN_REPORT',
  'CHANGED_MEANWHILE',
  'UNKNOWN_EXPENSE',
  'MILEAGE_RATE_MISSING',
] as const
type SingleRefusal = (typeof SINGLE_REFUSALS)[number]

/** An expense as the person saw it. */
type SeenExpense = { id: string; version: number }

type SingleResult = {
  id: string
  /** The report that was made for the expense. Null when it was not sent. */
  reportId: string | null
  code: SingleRefusal | null
  /** With `EXPENSES_INCOMPLETE`. */
  missing?: string[]
  /** With `UNCONFIRMED_FIELDS`. */
  fields?: string[]
  /** With `RULE_BLOCKS`. */
  findings?: Finding[]
}

/** How often an expense that moves between two queries is looked at again. */
const ATTEMPTS = 3

/** Adds the route that sends expenses on their own. */
export async function singleRoute(app: FastifyInstance, deps: Deps): Promise<void> {
  app.post<{ Body: { expenses: SeenExpense[]; explanations: Explanation[] } }>(
    '/api/expenses/submit',
    {
      config: { access: 'expense.create' },
      schema: {
        summary: 'Sends expenses on their own, without a report, and says for each why it was not sent',
        body: closed(
          {
            expenses: { ...listOf(closed({ id: uuid, version }, ['id', 'version'])), minItems: 1, maxItems: 50 },
            explanations,
          },
          ['expenses', 'explanations'],
        ),
        response: {
          200: answer({
            results: listOf(
              answer(
                { id: text, reportId: nullable(text), code: { ...nullable(text), enum: [...SINGLE_REFUSALS, null] } },
                { missing: listOf(text), fields: listOf(text), findings: blocking },
              ),
            ),
          }),
          429: limitReached(),
        },
      },
    },
    async (request) => ({ results: await sendAlone(deps, memberOf(request), request.body) }),
  )
}

/**
 * Sends expenses on their own, each in its own transaction: one that is refused holds up no other. Reimbear makes a
 * report of each, which goes the way of any other. One that is sent already answers as the first time. Whoever has to
 * know of several gets one email.
 */
async function sendAlone(
  deps: Deps,
  member: Member,
  { expenses, explanations }: { expenses: readonly SeenExpense[]; explanations: readonly Explanation[] },
): Promise<SingleResult[]> {
  const explained = explainedBy(explanations)
  checkNamed(
    explanations,
    expenses.map(({ id }) => id),
  )
  await countSending(deps, member.userId)
  const results = new Map<SeenExpense, SingleResult>()
  const held: HeldEmail[] = []
  try {
    for (const seen of await asCounted(deps, member, expenses)) {
      try {
        const { reportId, emails } = await sendOne(deps, member, seen, explained)
        held.push(...emails)
        results.set(seen, { id: seen.id, reportId, code: null })
      } catch (error) {
        results.set(seen, refusedResult(seen.id, error))
      }
    }
  } finally {
    // Also when one failed: those before it are sent.
    await tellOfAll(deps, member, held)
  }
  return expenses.flatMap((seen) => results.get(seen) ?? [])
}

/**
 * In the order in which a sum and the scale of a year count them, which is that of a report and of the preview. In
 * another one, a limit would be exceeded by another expense than the one that its owner was asked about.
 */
async function asCounted(deps: Deps, member: Member, seen: readonly SeenExpense[]): Promise<SeenExpense[]> {
  const ids = seen.map(({ id }) => id)
  const rows = await withCompany(deps.db, member.companyId, (tx) =>
    tx
      .select({ expenseId: expense.id, spentOn: expense.spentOn, createdAt: expense.createdAt })
      .from(expense)
      .where(and(isOwn(member.companyId, member.userId), inArray(expense.id, ids))),
  )
  const placeOf = new Map(
    rows
      .map((row) => ({ ...row, spentOn: row.spentOn ?? '' }))
      .toSorted(byDay)
      .map((row, place) => [row.expenseId, place]),
  )
  // What is not found is refused, wherever it stands.
  const place = ({ id }: SeenExpense) => placeOf.get(sameCase(id)) ?? rows.length
  return seen.toSorted((one, other) => place(one) - place(other))
}

/** The expenses are sent by now, and each has its notice in the app. A failure here must not say that they are not. */
async function tellOfAll(deps: Deps, { companyId, userId }: Member, held: readonly HeldEmail[]): Promise<void> {
  if (held.length === 0) return
  try {
    await withCompany(deps.db, companyId, (tx) => sendHeld(tx, deps, { companyId, actorId: userId }, held))
    deps.outbox.dispatchSoon()
  } catch (error) {
    deps.log.error({ company: companyId, code: errorCode(error) }, 'The emails about expenses could not be written')
  }
}

function refusedResult(id: string, error: unknown): SingleResult {
  const code = error instanceof ApiError ? SINGLE_REFUSALS.find((each) => each === error.code) : undefined
  if (!(error instanceof ApiError) || !code) throw error
  // There is only one expense that they can be about.
  const { expenses, findings } = error.extra as {
    expenses?: Pick<SingleResult, 'missing' | 'fields'>[]
    findings?: Finding[]
  }
  const { missing, fields } = expenses?.[0] ?? {}
  return {
    id,
    reportId: null,
    code,
    ...(missing && { missing }),
    ...(fields && { fields }),
    ...(findings && { findings }),
  }
}

/** The report of an expense that is sent, and the emails about it that are still to be written. */
type SentAlone = { reportId: string; emails: HeldEmail[] }

async function sendOne(deps: Deps, member: Member, seen: SeenExpense, explained: Explained): Promise<SentAlone> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const sent = await withCompany(deps.db, member.companyId, (tx) => trySend(tx, deps, member, seen, explained))
    if (sent !== null) return sent
  }
  throw new ApiError(409, 'CHANGED_MEANWHILE')
}

/** Returns what was sent, or null when the expense moved before it was locked: nothing is written then. */
async function trySend(
  tx: Tx,
  deps: Deps,
  member: Member,
  { id, version }: SeenExpense,
  explained: Explained,
): Promise<SentAlone | null> {
  const { companyId, userId: ownerId } = member
  const seen = await ownExpense(tx, member, id)
  if (!seen) throw new ApiError(422, 'UNKNOWN_EXPENSE')
  const [held] = seen.reportId === null ? [] : await lockReports(tx, [seen.reportId])
  const [row] = await lockExpenses(tx, [seen.id])
  if (!row || row.withdrawnAt !== null) throw new ApiError(422, 'UNKNOWN_EXPENSE')
  if (row.reportId !== seen.reportId) return null
  if (held && !held.single) throw new ApiError(409, 'EXPENSE_IN_REPORT')
  if (held && held.state !== 'draft') return { reportId: held.id, emails: [] }
  versionGuard(version, row.version)

  const prepared = await prepare(tx, deps, member, [row], explained)
  // The one that it came back in, or a new one. Its number is taken last, so that one that is refused holds up nobody.
  let draft = held
  if (!draft) {
    const { currency } = prepared.settings
    const title = titleOf(prepared.expenses)
    draft = await insertDraft(tx, { id: randomUUID(), companyId, ownerId, title, currency, single: true })
    await moveExpenses(tx, companyId, [row], draft.id)
  }
  const emails: HeldEmail[] = []
  await send(tx, deps, member, draft, prepared, emails)
  return { reportId: draft.id, emails }
}
