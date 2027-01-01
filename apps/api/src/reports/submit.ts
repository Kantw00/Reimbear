import { createHash } from 'node:crypto'
import type { KeptReading } from '@reimbear/reading'
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import { canonicalJson } from '../audit/canonical-json.ts'
import type { Member } from '../auth/guard.ts'
import { notFound, versionGuard } from '../business/ids.ts'
import { reading } from '../db/accounting-schema.ts'
import type { Tx } from '../db/client.ts'
import {
  type ExpenseRow,
  expense,
  type ReportRow,
  receipt,
  report,
  reportSubmission,
  ruleFinding,
} from '../db/expense-schema.ts'
import { lockReports } from '../db/locks.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { categoriesWithAttendees, hideOthers, type Judged, judge, missingOf } from '../expenses/checks.ts'
import { sameCase } from '../expenses/content.ts'
import { lockFiles } from '../expenses/duplicates.ts'
import { convertPaid } from '../expenses/money.ts'
import { partsOf } from '../expenses/view.ts'
import { fixMileage } from '../mileage/slots.ts'
import { noteOf } from '../mileage/texts.ts'
import type { HeldEmail } from '../notices/notify.ts'
import { answersToKeep, factsToGive, type PolicyAnswers } from '../policy/answers.ts'
import { READ_FIELDS } from '../reading/fields.ts'
import { keptUntil } from '../review/retention.ts'
import { heldAccountingOf } from '../settings/service.ts'
import { lockHeld } from './drafts.ts'
import { moveReport } from './engine.ts'
import { countSending } from './limits.ts'
import { type SentContent, sentContent } from './load.ts'
import type { AccountingSettings, Finding, FullExpense, ReportTotals } from './shapes.ts'

/** What the person says of something that is found. */
export type Explanation = { expenseId: string; kind: Finding['kind']; text: string }
/** The same, by expense and kind. */
export type Explained = ReadonlyMap<string, string>

/** An amount that the submission fixed otherwise than the person saw it. `from` is null when there was no rate yet. */
export type ChangedAmount = { expenseId: string; from: number | null; to: number }
export type Sent = { total: number; changedAmounts: ChangedAmount[]; version: number }

/** What the expenses of a submission are, once nothing about them can be refused any more. */
export type Prepared = {
  expenses: FullExpense[]
  totals: ReportTotals
  changedAmounts: ChangedAmount[]
  settings: AccountingSettings
}

/** Longer titles, such as those of a trip between two long addresses, are cut there. */
const TITLE_LENGTH = 200

/** How many findings one query stores: PostgreSQL takes 65,535 parameters at most, and each finding has several. */
const FINDINGS_AT_ONCE = 1000

/** Sends a report to whoever approves it. */
export async function submitReport(
  deps: Deps,
  member: Member,
  id: string,
  { version, explanations }: { version: number; explanations: readonly Explanation[] },
): Promise<Sent> {
  const { companyId, userId } = member
  const explained = explainedBy(explanations)
  await countSending(deps, userId)
  const sent = await withCompany(deps.db, companyId, async (tx) => {
    const [row] = await lockReports(tx, [id])
    if (row?.ownerId !== userId) throw notFound()
    if (row.state !== 'draft') throw new ApiError(409, 'REPORT_NOT_DRAFT')
    versionGuard(version, row.version)
    const held = await lockHeld(tx, companyId, row.id)
    if (held.length === 0) throw new ApiError(422, 'REPORT_EMPTY')
    checkNamed(
      explanations,
      held.map((each) => each.id),
    )
    return send(tx, deps, member, row, await prepare(tx, deps, member, held, explained))
  })
  deps.outbox.dispatchSoon()
  return sent
}

/** Reads the explanations of a request. Two of the same thing cannot both be kept, and are refused. */
export function explainedBy(explanations: readonly Explanation[]): Explained {
  const explained = new Map(explanations.map(({ expenseId, kind, text }) => [keyOf(expenseId, kind), noteOf(text)]))
  if (explained.size < explanations.length) throw new ApiError(400, 'INVALID_REQUEST')
  return explained
}

/** Refuses an explanation about an expense that is not sent. One about something that is no longer found says nothing. */
export function checkNamed(explanations: readonly Explanation[], expenseIds: readonly string[]): void {
  const sent = new Set(expenseIds.map((id) => sameCase(id)))
  if (explanations.some(({ expenseId }) => !sent.has(sameCase(expenseId)))) throw new ApiError(400, 'INVALID_REQUEST')
}

const keyOf = (expenseId: string, kind: string) => `${sameCase(expenseId)} ${kind}`

/**
 * Fixes what expenses are when they are sent: the rates of today, the place of each trip in its year, and what was read
 * on each receipt. Then it refuses what cannot be sent. The expenses are locked, and in a draft or in no report.
 *
 * It takes no number and writes nothing of a report, so that the report of a single expense can be made after it.
 */
export async function prepare(
  tx: Tx,
  deps: Deps,
  member: Member,
  rows: readonly ExpenseRow[],
  explained: Explained,
): Promise<Prepared> {
  const { companyId } = member
  const ids = rows.map(({ id }) => id)
  const settings = await heldAccountingOf(tx, companyId)
  for (const row of rows) await renewRate(tx, settings, row)
  await requireComplete(tx, settings, await partsOf(tx, companyId, await readRows(tx, companyId, ids)))
  const flags = await fixMileage(tx, deps, companyId, ids)

  const fixed = await readRows(tx, companyId, ids)
  const readings = await fixReadings(tx, companyId, fixed)
  const read = (await partsOf(tx, companyId, fixed)).map((full) => ({
    ...full,
    reading: readings.get(full.row.id) ?? null,
  }))

  await lockFiles(tx, companyId, read)
  const judged = await judge(tx, deps, companyId, read, 'sending')
  requireConfirmed(read, judged)
  refuseIncomplete(read.map(({ row }) => ({ id: row.id, missing: factsToGive(row, judged.get(row.id)?.policy) })))
  const expenses = read.map((full) => {
    const { id } = full.row
    const findings = [...(judged.get(id)?.findings ?? []), ...(flags.get(id) ?? [])]
    return {
      ...full,
      findings: findings.map((each) => ({ ...each, explanation: explained.get(keyOf(id, each.kind)) ?? null })),
    }
  })
  await refuseBlocked(tx, member, expenses)
  await keepAnswers(
    tx,
    companyId,
    fixed.map((row) => {
      const answers = judged.get(row.id)?.policy ?? null
      return { row, answers: answers && answersToKeep(answers) }
    }),
  )

  const seen = new Map(rows.map((row) => [row.id, row.companyAmount]))
  const changedAmounts = expenses.flatMap(({ row: { id: expenseId, companyAmount } }) => {
    const from = seen.get(expenseId) ?? null
    return companyAmount === null || companyAmount === from ? [] : [{ expenseId, from, to: companyAmount }]
  })
  const amounts = expenses.map(({ row }) => row.companyAmount ?? 0)
  const totals = { total: sumOf(amounts), paidOut: sumOf(amounts.filter((amount) => amount > 0)) }
  return { expenses, totals, changedAmounts, settings }
}

const sumOf = (amounts: readonly number[]) => amounts.reduce((sum, amount) => sum + amount, 0)

/**
 * Keeps what is sent as it is now, and moves the report. `row` is a draft that holds exactly these expenses. `hold` takes
 * the emails, for whoever sends several.
 */
export async function send(
  tx: Tx,
  deps: Deps,
  { companyId, userId }: Member,
  row: ReportRow,
  { expenses, totals, changedAmounts, settings }: Prepared,
  hold?: HeldEmail[],
): Promise<Sent> {
  const { total } = totals
  const { id: reportId, round } = row
  // The expense of a single report may have been corrected since it was named after it.
  const title = row.single ? titleOf(expenses) : row.title
  if (title !== row.title) {
    await tx
      .update(report)
      .set({ title })
      .where(and(eq(report.companyId, companyId), eq(report.id, reportId)))
  }
  const receipts = await lockForGood(tx, settings, expenses)

  const findings = expenses.flatMap(({ row, findings }) =>
    findings.map((finding) => ({ companyId, expenseId: row.id, round, ...finding })),
  )
  for (let from = 0; from < findings.length; from += FINDINGS_AT_ONCE) {
    await tx.insert(ruleFinding).values(findings.slice(from, from + FINDINGS_AT_ONCE))
  }

  // Read again: they are locked now, and in this report.
  const rows = new Map(
    (
      await readRows(
        tx,
        companyId,
        expenses.map((full) => full.row.id),
      )
    ).map((each) => [each.id, each]),
  )
  const asSent = expenses.map((full) => ({ ...full, row: rows.get(full.row.id) ?? full.row }))
  const text = canonicalJson(sentContent({ row: { ...row, title }, expenses: asSent }, receipts, settings.taxMode))
  await tx.insert(reportSubmission).values({
    companyId,
    reportId,
    round,
    total,
    content: JSON.parse(text) as SentContent,
    sha256: createHash('sha256').update(text, 'utf8').digest(),
  })

  const { version } = await moveReport(tx, deps, {
    companyId,
    reportId,
    action: 'submit',
    by: { as: 'owner', userId },
    version: row.version,
    totals,
    hold,
  })
  return { total, changedAmounts, version }
}

/** What an expense that is sent on its own is called: its merchant in Latin letters, or where its trip goes. */
export function titleOf([full]: readonly FullExpense[]): string {
  const { row, trip } = full ?? {}
  const title = trip ? `${trip.fromPlace} – ${trip.toPlace}` : (row?.merchantLatin ?? row?.merchant)
  if (!title) throw new Error('A single expense has neither a merchant nor a trip')
  return [...title].slice(0, TITLE_LENGTH).join('')
}

/** In the order in which a report shows them. */
async function readRows(tx: Tx, companyId: string, ids: readonly string[]): Promise<ExpenseRow[]> {
  return tx
    .select()
    .from(expense)
    .where(and(eq(expense.companyId, companyId), inArray(expense.id, [...ids])))
    .orderBy(asc(expense.spentOn), asc(expense.createdAt), asc(expense.id))
}

/**
 * Looks the official rate up once more when the one that was used is of a day before the expense, or when there was
 * none: that of this morning's expense was published this afternoon. What the person said of the rate stays.
 */
async function renewRate(tx: Tx, { currency: companyCurrency }: AccountingSettings, row: ExpenseRow): Promise<void> {
  const { kind, amount, currency, spentOn: day, companyAmount, rate, rateSource, rateDay } = row
  if (kind !== 'purchase' || amount === null || currency === null || day === null) return
  if (rateSource !== null && rateSource !== 'ecb' && rateSource !== 'ec-monthly') return
  if (companyAmount !== null && rateDay !== null && rateDay >= day) return
  const converted = await convertPaid(tx, { amount, currency, day, companyCurrency }, null)
  if (converted.companyAmount === null) return
  if (converted.rate === rate && converted.rateDay === rateDay && converted.companyAmount === companyAmount) return
  await tx
    .update(expense)
    .set({ ...converted, version: sql`${expense.version} + 1`, updatedAt: new Date() })
    .where(and(eq(expense.companyId, row.companyId), eq(expense.id, row.id)))
}

async function requireComplete(tx: Tx, settings: AccountingSettings, expenses: readonly FullExpense[]): Promise<void> {
  const withAttendees = await categoriesWithAttendees(tx, settings.companyId)
  refuseIncomplete(
    expenses.map((full) => ({
      id: full.row.id,
      missing: missingOf(full, withAttendees.has(full.row.categoryId ?? ''), settings),
    })),
  )
}

function refuseIncomplete(expenses: readonly { id: string; missing: readonly string[] }[]): void {
  const incomplete = expenses.filter(({ missing }) => missing.length > 0)
  if (incomplete.length > 0) throw new ApiError(422, 'EXPENSES_INCOMPLETE', { expenses: incomplete })
}

/** Says for good which reading each expense was made from, the last of its receipt, and returns what it read. */
async function fixReadings(tx: Tx, companyId: string, rows: readonly ExpenseRow[]): Promise<Map<string, KeptReading>> {
  const receiptIds = rows.map(({ receiptId }) => receiptId).filter((id) => id !== null)
  const last =
    receiptIds.length === 0
      ? []
      : await tx
          .selectDistinctOn([reading.receiptId], {
            id: reading.id,
            receiptId: reading.receiptId,
            fields: reading.fields,
          })
          .from(reading)
          .where(
            and(eq(reading.companyId, companyId), inArray(reading.receiptId, receiptIds), eq(reading.state, 'done')),
          )
          .orderBy(reading.receiptId, desc(reading.finishedAt), desc(reading.createdAt))
  const lastOf = new Map(last.map((each) => [each.receiptId, each]))
  const fields = new Map<string, KeptReading>()
  for (const { id, receiptId, readingId } of rows) {
    const read = receiptId === null ? undefined : lastOf.get(receiptId)
    // The server wrote it, from an answer that it had checked.
    if (read) fields.set(id, read.fields as KeptReading)
    if ((read?.id ?? null) === readingId) continue
    await tx
      .update(expense)
      .set({ readingId: read?.id ?? null })
      .where(and(eq(expense.companyId, companyId), eq(expense.id, id)))
  }
  return fields
}

/** Says for good what the policy says of each expense. The rules can change tomorrow, and the sums too. */
async function keepAnswers(
  tx: Tx,
  companyId: string,
  said: readonly { row: ExpenseRow; answers: PolicyAnswers | null }[],
): Promise<void> {
  const changed = said.filter(({ row, answers }) => answers !== null || row.policyAnswers !== null)
  if (changed.length === 0) return
  const rows = JSON.stringify(changed.map(({ row: { id }, answers }) => ({ id, answers })))
  await tx.execute(sql`
    update app.expense as e set policy_answers = nullif(s.answers, 'null'::jsonb)
    from jsonb_to_recordset(${rows}::jsonb) as s (id uuid, answers jsonb)
    where e.company_id = ${companyId}::uuid and e.id = s.id`)
}

/**
 * Refuses what was read with a doubt and that the person did not look at. Where nothing was read, they typed it. A fact
 * for the policy counts where a rule goes by it and the expense says it: an app from before there were policies has no
 * place to say or to confirm one, and whoever approves is told that it is missing.
 */
function requireConfirmed(expenses: readonly FullExpense[], judged: ReadonlyMap<string, Judged>): void {
  const unconfirmed = expenses
    .map(({ row, reading }) => {
      const facts = judged.get(row.id)?.usedFacts ?? []
      const doubted =
        reading === null
          ? []
          : [
              ...READ_FIELDS.filter((name) => !reading[name].certain && reading[name].value !== null),
              ...facts.filter((name) => reading.facts?.[name]?.certain === false && row[name] !== null),
            ]
      return { id: row.id, fields: doubted.filter((name) => !row.confirmedFields.includes(name)) }
    })
    .filter(({ fields }) => fields.length > 0)
  if (unconfirmed.length > 0) throw new ApiError(422, 'UNCONFIRMED_FIELDS', { expenses: unconfirmed })
}

async function refuseBlocked(tx: Tx, member: Member, expenses: readonly FullExpense[]): Promise<void> {
  const blocking = new Map(
    expenses.map(({ row, findings }) => [row.id, findings.filter(({ level }) => level === 'block')]),
  )
  const shown = await hideOthers(tx, member, blocking)
  const findings = [...shown].flatMap(([expenseId, list]) => list.map((finding) => ({ expenseId, ...finding })))
  if (findings.length > 0) throw new ApiError(422, 'RULE_BLOCKS', { findings })
}

/**
 * Keeps the expenses and their receipts from being deleted from now on: the receipts until the end of the year in which
 * the period of the company ends, or later if that was decided before. Without a period they have no last day, and stay.
 * Returns the SHA-256 of each receipt.
 */
async function lockForGood(
  tx: Tx,
  settings: AccountingSettings,
  expenses: readonly FullExpense[],
): Promise<Map<string, Buffer>> {
  const { companyId } = settings
  const ids = expenses.map(({ row }) => row.id)
  await tx
    .update(expense)
    .set({ lockedAt: sql`coalesce(${expense.lockedAt}, now())` })
    .where(and(eq(expense.companyId, companyId), inArray(expense.id, ids)))

  const receiptIds = expenses.map(({ row }) => row.receiptId).filter((id) => id !== null)
  if (receiptIds.length === 0) return new Map()
  const areSent = and(eq(receipt.companyId, companyId), inArray(receipt.id, receiptIds))
  // In one order, because two reports can hold the same receipts.
  const rows = await tx
    .select({ id: receipt.id, sha256: receipt.sha256 })
    .from(receipt)
    .where(areSent)
    .orderBy(receipt.id)
    .for('no key update')
  const until = keptUntil(settings, new Date())
  await tx
    .update(receipt)
    .set({
      lockedAt: sql`coalesce(${receipt.lockedAt}, now())`,
      retainUntil: sql`greatest(${receipt.retainUntil}, ${until}::date)`,
    })
    .where(areSent)
  return new Map(rows.map(({ id, sha256 }) => [id, sha256]))
}
