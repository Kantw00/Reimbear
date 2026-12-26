import type { ExtractTablesWithRelations } from 'drizzle-orm'
import {
  drizzle,
  type NodePgClient,
  type NodePgDatabase,
  type NodePgQueryResultHKT,
  NodePgSession,
  NodePgTransaction,
} from 'drizzle-orm/node-postgres'
import { PgDialect, type PgTransaction } from 'drizzle-orm/pg-core'
import pg from 'pg'
import * as schema from './schema.ts'

export type Schema = typeof schema

/** The database handle, backed by a connection pool. Close it with `db.$client.end()`. */
export type Db = NodePgDatabase<Schema> & { $client: pg.Pool }

/** One open transaction, as `withCompany` hands it to its callback. */
export type Tx = PgTransaction<NodePgQueryResultHKT, Schema, ExtractTablesWithRelations<Schema>>

/** How Drizzle writes SQL. `createDb` passes no option that changes it, so every handle writes the same SQL. */
const dialect = new PgDialect()

/**
 * Opens a pool of connections. A query that gets no connection within `connectionTimeoutMs` fails, whether the
 * server does not answer or every connection is taken: waiting without a limit would freeze every request.
 */
export function createDb(url: string, options: { maxConnections?: number; connectionTimeoutMs?: number } = {}): Db {
  const pool = new pg.Pool({
    connectionString: url,
    max: options.maxConnections ?? 10,
    connectionTimeoutMillis: options.connectionTimeoutMs ?? 5_000,
  })
  // The pool reports here a connection that broke while nobody used it, and has already discarded it. Without a
  // listener that event stops the process. If the database is unreachable, the next query fails and says so.
  pool.on('error', () => {})
  return drizzle({ client: pool, schema })
}

/**
 * Makes a transaction handle whose queries go to `connection`. It sends nothing by itself: the caller starts and
 * ends the transaction.
 *
 * Drizzle makes such a handle only inside `db.transaction`, which also decides when the transaction ends and gives
 * no way to turn the handle off at that moment. `withCompany` needs both, so the handle is put together here, from
 * the same parts as Drizzle uses.
 */
export function createTx(db: Db, connection: NodePgClient): Tx {
  const { fullSchema, schema: tables, tableNamesMap } = db._
  const relations = tables && { fullSchema, schema: tables, tableNamesMap }
  return new NodePgTransaction(dialect, new NodePgSession(connection, dialect, relations), relations)
}
