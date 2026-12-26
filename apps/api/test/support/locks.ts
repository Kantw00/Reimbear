import { sql } from 'drizzle-orm'
import { expect } from 'vitest'
import type { Db, Tx } from '../../src/db/client.ts'

/** Resolves once `count` queries of this database wait for the lock of another transaction. */
export async function untilWaiting(superDb: Db, count: number): Promise<void> {
  await expect
    .poll(async () => {
      const { rows } = await superDb.execute(
        sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
      )
      return rows.length
    })
    .toBe(count)
}

/** Makes every event of a company wait until `tx` ends, as an event that is being recorded there would. */
export async function lockLog(tx: Tx, companyId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`reimbear.audit:${companyId}`}, 0))`)
}
