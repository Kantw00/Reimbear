import { sql } from 'drizzle-orm'
import type { Db } from '../../src/db/client.ts'

// Readers for assertions on what is stored, whatever the company. Row-level security hides rows from every role of
// the product, so each reader takes a handle made from `superuserUrl`.

/** Every row of a table as PostgreSQL returns it, with the names of its columns. `table` is written `schema.table`. */
export async function rawRows(superDb: Db, table: string): Promise<Record<string, unknown>[]> {
  return (await superDb.execute(sql`select * from ${sql.raw(table)}`)).rows
}

/** The actions in the activity log of a company, from the first event to the last. */
export async function actionsOf(superDb: Db, companyId: string): Promise<string[]> {
  const events = await superDb.execute<{ action: string }>(
    sql`select action from app.audit_event where company_id = ${companyId} order by seq`,
  )
  return events.rows.map((event) => event.action)
}

/** How many events of one kind the activity log of a company holds. */
export async function countEvents(superDb: Db, companyId: string, action: string): Promise<number> {
  return (await actionsOf(superDb, companyId)).filter((recorded) => recorded === action).length
}
