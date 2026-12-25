import type { ExtractTablesWithRelations } from 'drizzle-orm'
import { drizzle, type NodePgDatabase, type NodePgQueryResultHKT } from 'drizzle-orm/node-postgres'
import type { PgTransaction } from 'drizzle-orm/pg-core'
import pg from 'pg'
import * as schema from './schema.ts'

export type Schema = typeof schema

/** The database handle, backed by a connection pool. Close it with `db.$client.end()`. */
export type Db = NodePgDatabase<Schema> & { $client: pg.Pool }

/** One open transaction, as `withCompany` hands it to its callback. */
export type Tx = PgTransaction<NodePgQueryResultHKT, Schema, ExtractTablesWithRelations<Schema>>

export function createDb(url: string, options: { maxConnections?: number } = {}): Db {
  const pool = new pg.Pool({ connectionString: url, max: options.maxConnections ?? 10 })
  // The pool reports here a connection that broke while nobody used it, and has already discarded it. Without a
  // listener that event stops the process. If the database is unreachable, the next query fails and says so.
  pool.on('error', () => {})
  return drizzle({ client: pool, schema })
}
