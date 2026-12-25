import { sql } from 'drizzle-orm'
import pg from 'pg'
import type { Db, Tx } from './client.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Runs `fn` in a transaction that sees and changes the rows of one company only. This is the only way to reach
 * business tables: outside it, row-level security hides every row and refuses every new one.
 *
 * The company is set for the transaction alone, so the connection goes back to the pool without it. It must never
 * be set for a whole session (`SET app.company_id`, or `set_config` with `false`): the next request to get that
 * connection would read this company's rows.
 *
 * Every query on `tx` must be awaited before `fn` resolves. A query left running is sent after the commit, on a
 * connection that may by then serve another company.
 */
export async function withCompany<T>(db: Db, companyId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  // A transaction would also be accepted by the code below, as a savepoint. The company set inside a savepoint
  // stays after it is released, so the outer transaction would go on with the wrong company.
  if (!(db.$client instanceof pg.Pool)) throw new Error('withCompany needs the database handle, not a transaction')
  if (!UUID.test(companyId)) throw new Error('The company id must be a UUID')
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.company_id', ${companyId}, true)`)
    return fn(tx)
  })
}
