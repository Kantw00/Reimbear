import { and, eq, isNull } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import type { RateLimitRule } from '../auth/rate-limit.ts'
import type { Created } from '../business/ids.ts'
import { countOne, requirePlace } from '../business/limits.ts'
import type { Tx } from '../db/client.ts'
import { expense } from '../db/expense-schema.ts'
import type { Deps } from '../deps.ts'

/** More than the receipts that a person can send in a day, so that a month that is brought in at once is not refused. */
const NEW_EXPENSES: RateLimitRule = { name: 'expense:new', max: 300, windowSeconds: 3_600 }
const MOST_UNSENT = 2_000

/** Runs what adds a purchase or a trip. Only one that is new counts against the limit of an hour. */
export async function withinHourlyLimit<T extends { created: Created }>(
  deps: Deps,
  { companyId, userId }: Member,
  create: () => Promise<T>,
): Promise<T> {
  const giveBack = await countOne(deps, NEW_EXPENSES, `${companyId}|${userId}`, 'TOO_MANY_NEW_EXPENSES')
  try {
    const result = await create()
    if (result.created === 'existing') await giveBack()
    return result
  } catch (error) {
    await giveBack()
    throw error
  }
}

/** Refuses one more expense when the person has too many that they never sent. */
export async function requirePlaceForExpense(tx: Tx, companyId: string, ownerId: string): Promise<void> {
  const unsent = and(eq(expense.companyId, companyId), eq(expense.ownerId, ownerId), isNull(expense.lockedAt))
  const code = 'TOO_MANY_UNSENT_EXPENSES'
  await requirePlace(tx, expense, unsent, { of: `${companyId}:${ownerId}`, most: MOST_UNSENT, code })
}
