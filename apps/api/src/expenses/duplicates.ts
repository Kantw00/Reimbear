import { createHash } from 'node:crypto'
import { type CheckedExpense, plainMerchant } from '@reimbear/core'
import { and, eq, inArray, type SQL, sql } from 'drizzle-orm'
import type { Tx } from '../db/client.ts'
import { expense, type MileageTripRow, mileageTrip, receipt } from '../db/expense-schema.ts'
import type { FullExpense } from '../reports/shapes.ts'

/**
 * How many duplicates of one expense are named. Without an end, 500 expenses with one receipt, such as the statement of
 * a card, would give 250,000 findings.
 */
export const DUPLICATES_NAMED = 10

/** The SHA-256 of the files of these receipts, by the id of the receipt. */
export async function hashesOf(tx: Tx, companyId: string, expenses: readonly FullExpense[]) {
  const ids = expenses.map(({ row }) => row.receiptId).filter((id) => id !== null)
  if (ids.length === 0) return new Map<string, string>()
  const rows = await tx
    .select({ id: receipt.id, sha256: receipt.sha256 })
    .from(receipt)
    .where(and(eq(receipt.companyId, companyId), inArray(receipt.id, ids)))
  return new Map(rows.map(({ id, sha256 }) => [id, sha256.toString('hex')]))
}

/**
 * Makes the other submissions of these files in the company wait until the transaction ends, so that of two who send
 * the same receipt at the same moment, the second one sees the first. Call it before the duplicates are looked for.
 */
export async function lockFiles(tx: Tx, companyId: string, expenses: readonly FullExpense[]): Promise<void> {
  const hashes = new Set((await hashesOf(tx, companyId, expenses)).values())
  if (hashes.size === 0) return
  // Always in the same order, so that two transactions never wait for each other.
  const locks = JSON.stringify([...hashes].sort().map((hash) => `reimbear.file:${companyId}:${hash}`))
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(name, 0)) from jsonb_array_elements_text(${locks}::jsonb) as name`,
  )
}

/**
 * The expenses of the company that each of these, as it is stored, may repeat: those with the same file, and those of
 * the same person with the same day, amount and merchant. At most ten for each, by its id: first those that were sent in
 * another report, which may be paid already, then what stands beside it, and of each the same file first, from the
 * oldest. The draft of someone else is left out, because it is their own business until they send it. So are a reversal,
 * what it took back and what its owner withdrew: none is paid.
 *
 * The database chooses them. One person can make thousands of equal expenses, and comparing them here would hold the
 * only thread, which every company shares.
 */
export async function possibleDuplicates(
  tx: Tx,
  companyId: string,
  expenses: readonly FullExpense[],
): Promise<Map<string, CheckedExpense[]>> {
  if (expenses.length === 0) return new Map()
  const ids = sql.join(
    expenses.map(({ row }) => sql`${row.id}::uuid`),
    sql`, `,
  )
  const { rows: pairs } = await tx.execute<{ judged: string; other: string }>(sql`
    select j.id as judged, found.id as other
    from app.expense as j
    cross join lateral (
      with sent_elsewhere as materialized (
        ${oldest(1, SAME_FILE, SENT_ELSEWHERE)} union all ${oldest(2, SAME_PURCHASE, SENT_ELSEWHERE)}
      ), beside as (
        ${oldest(3, SAME_FILE, sql`case when e.locked_at is null then e.owner_id end = j.owner_id`)}
        union all ${oldest(4, SAME_PURCHASE, sql`e.locked_at is null`)}
        union all ${oldest(3, SAME_FILE, SENT_FROM_HERE)}
        union all ${oldest(4, SAME_PURCHASE, SENT_FROM_HERE)}
      )
      select id, created_at, min(place) as place
      from (select * from sent_elsewhere union all select * from beside) as each
      group by id, created_at
      order by place, created_at, id
      limit ${DUPLICATES_NAMED}
    ) as found
    where j.company_id = ${companyId}::uuid and j.id in (${ids})
    order by j.id, found.place, found.created_at, found.id`)
  const others = await checkedByIds(tx, companyId, [...new Set(pairs.map(({ other }) => other))])
  const found = new Map<string, CheckedExpense[]>()
  for (const { judged, other } of pairs) {
    const checked = others.get(other)
    if (!checked) continue
    const list = found.get(judged)
    if (list) list.push(checked)
    else found.set(judged, [checked])
  }
  return found
}

// `j` is the expense that is judged, and `e` another one. Each pair of conditions below is that of an index, which gives
// the expenses in order.

const SAME_FILE = sql`e.receipt_sha256 = j.receipt_sha256`
/** It holds the person too. */
const SAME_PURCHASE = sql`e.purchase_sha256 = j.purchase_sha256`

const SENT_ELSEWHERE = sql`e.locked_at is not null and e.report_id is distinct from j.report_id`
/**
 * Read only when there is still a place: fewer than ten were then sent elsewhere, so that few are passed over before
 * those of this report.
 */
const SENT_FROM_HERE = sql`e.locked_at is not null and e.report_id is not distinct from j.report_id
  and (select count(distinct id) from sent_elsewhere) < ${DUPLICATES_NAMED}`

/** The oldest that are alike, for the place that they take among all. */
function oldest(place: number, isAlike: SQL, isWhere: SQL): SQL {
  return sql`(
    select ${sql.raw(String(place))} as place, e.id, e.created_at
    from app.expense as e
    where e.company_id = j.company_id and ${isAlike} and ${isWhere}
      and e.withdrawn_at is null and e.kind <> 'reversal' and e.id <> j.id
      and not exists (select from app.expense as r where r.company_id = e.company_id and r.reverses_id = e.id)
    order by e.created_at, e.id
    limit ${DUPLICATES_NAMED}
  )`
}

/** These expenses as the rules look at them. Only what the rules need is read: there can be thousands. */
async function checkedByIds(tx: Tx, companyId: string, ids: string[]): Promise<Map<string, CheckedExpense>> {
  if (ids.length === 0) return new Map()
  const rows = await tx
    .select({
      row: {
        id: expense.id,
        ownerId: expense.ownerId,
        categoryId: expense.categoryId,
        spentOn: expense.spentOn,
        merchant: expense.merchant,
        amount: expense.amount,
        currency: expense.currency,
        companyAmount: expense.companyAmount,
        receiptId: expense.receiptId,
      },
      trip: { fromPlace: mileageTrip.fromPlace, toPlace: mileageTrip.toPlace },
      sha256: expense.receiptSha256,
    })
    .from(expense)
    .leftJoin(mileageTrip, and(eq(mileageTrip.companyId, expense.companyId), eq(mileageTrip.expenseId, expense.id)))
    .where(and(eq(expense.companyId, companyId), inArray(expense.id, ids)))
  return new Map(
    rows.map(({ row, trip, sha256 }) => [row.id, checkedOf({ row, trip }, sha256?.toString('hex') ?? null)]),
  )
}

type Way = Pick<MileageTripRow, 'fromPlace' | 'toPlace'>
type Compared = Pick<
  FullExpense['row'],
  'id' | 'ownerId' | 'categoryId' | 'spentOn' | 'merchant' | 'amount' | 'currency' | 'companyAmount' | 'receiptId'
>

/** An expense as the rules look at it. What a draft lacks is given a value that breaks no rule. */
export function checkedOf(
  { row, trip }: { row: Compared; trip: Way | null },
  receiptHash: string | null,
): CheckedExpense {
  return {
    id: row.id,
    personId: row.ownerId,
    category: row.categoryId ?? '',
    date: row.spentOn ?? '',
    merchant: comparedMerchant(row.merchant, trip),
    amount: row.amount ?? 0,
    currency: row.currency ?? '',
    companyAmount: row.companyAmount ?? 0,
    hasReceipt: row.receiptId !== null,
    receiptHash,
  }
}

/** Two trips of a day that cost the same are the same trip only when they go the same way. */
const comparedMerchant = (merchant: string | null, trip: Way | null): string =>
  trip ? `${trip.fromPlace} ${trip.toPlace}` : (merchant ?? '')

/**
 * What the column `merchant_sha256` holds. Every write of a merchant or of the way of a trip writes it too: without it,
 * the expense is found by its receipt only. It is a hash because an index takes no text as long as a name can become.
 */
export function merchantSha256(merchant: string | null, trip: Way | null = null): Buffer {
  return createHash('sha256')
    .update(plainMerchant(comparedMerchant(merchant, trip)), 'utf8')
    .digest()
}
