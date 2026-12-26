import { sql } from 'drizzle-orm'
import type { Tx } from './client.ts'
import { counter } from './expense-schema.ts'
import { canonicalUuid } from './uuid.ts'

/**
 * Takes `count` numbers of a series of the company, which starts at 1, and returns the first of them.
 *
 * The other transactions that take a number of the same series wait until this one ends. A transaction that is undone
 * gives its numbers back, so the series has no gap and no number twice.
 */
export async function nextNumber(
  tx: Tx,
  companyId: string,
  name: (typeof counter.$inferSelect)['name'],
  count = 1,
): Promise<number> {
  if (!Number.isSafeInteger(count) || count < 1) throw new RangeError(`Not a count of numbers: ${count}`)
  const [taken] = await tx
    .insert(counter)
    .values({ companyId: canonicalUuid(companyId, 'The company id'), name, value: count })
    .onConflictDoUpdate({
      target: [counter.companyId, counter.name],
      set: { value: sql`${counter.value} + ${count}` },
    })
    .returning({ last: counter.value })
  if (!taken) throw new Error('The database gave no number')
  return taken.last - count + 1
}
