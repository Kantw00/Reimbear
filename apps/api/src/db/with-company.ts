import { sql } from 'drizzle-orm'
import pg from 'pg'
import { createTx, type Db, type Tx } from './client.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const QUERY_AFTER_END = 'This query was made after its withCompany call had ended'

/**
 * Runs `fn` in a transaction that sees and changes the rows of one company only. This is the only way to reach
 * business tables: outside it, row-level security hides every row and refuses every new one.
 *
 * The company is set for the transaction alone, so the connection goes back to the pool without it. It must never
 * be set for a whole session (`SET app.company_id`, or `set_config` with `false`): the next request to get that
 * connection would read this company's rows.
 *
 * `tx` works until `fn` resolves or rejects, and refuses every query from that moment on. The connection may by
 * then serve another company, and such a query would run inside that company's transaction. A late query is not
 * only one that nobody awaited: in a `Promise.all`, the first branch that fails ends the transaction while the
 * other branches are still running, and their next query on `tx` is refused. A query that had already been sent
 * when `fn` settled still runs, before the commit or the rollback.
 */
export async function withCompany<T>(db: Db, companyId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  // A transaction would also be accepted by the code below, as a savepoint. The company set inside a savepoint
  // stays after it is released, so the outer transaction would go on with the wrong company.
  if (!(db.$client instanceof pg.Pool)) throw new Error('withCompany needs the database handle, not a transaction')
  if (!UUID.test(companyId)) throw new Error('The company id must be a UUID')
  const client = await db.$client.connect()
  let connectionLost = false
  // The server can close a connection between two queries, as it does to a transaction left idle too long. The
  // connection reports it here, and without a listener that event stops the process. The next query fails.
  const onConnectionError = () => {
    connectionLost = true
  }
  client.on('error', onConnectionError)
  let ended = false
  // What `tx` reaches the connection through. Drizzle calls nothing but `query` on a connection.
  const untilEnded = {
    query: (config: pg.QueryConfig, values?: unknown[]): Promise<pg.QueryResult> =>
      ended ? Promise.reject(new Error(QUERY_AFTER_END)) : client.query(config, values),
  } as unknown as pg.PoolClient
  // Starts and ends the transaction, on the connection itself. It never leaves this function.
  const control = createTx(db, client)
  try {
    await control.execute(sql`begin`)
    try {
      await control.execute(sql`select set_config('app.company_id', ${companyId}, true)`)
      const result = await fn(createTx(db, untilEnded))
      ended = true
      await control.execute(sql`commit`)
      return result
    } catch (error) {
      ended = true
      // If the connection is lost, closing it undoes the transaction, and the first error is the one to report.
      await control.execute(sql`rollback`).catch(() => {
        connectionLost = true
      })
      throw error
    }
  } finally {
    ended = true
    client.removeListener('error', onConnectionError)
    // A connection that was lost or could not be rolled back is closed, not handed to the next request.
    client.release(connectionLost)
  }
}
