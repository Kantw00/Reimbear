import { eq, sql } from 'drizzle-orm'
import type { Tx } from '../db/client.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { KEY_OWNERS } from './owned-keys.ts'

/**
 * Refuses a file of this size when the company has no room for it. What was deleted counts until its file has gone, some
 * days later: without it, whoever sends and deletes in turn would have no limit.
 */
export async function requireRoom(tx: Tx, deps: Deps, companyId: string, size: number): Promise<void> {
  let stored = size
  for (const { table } of KEY_OWNERS) {
    const [sum] = await tx
      .select({ bytes: sql<number>`coalesce(sum(${table.byteSize}), 0)`.mapWith(Number) })
      .from(table)
      .where(eq(table.companyId, companyId))
    stored += sum?.bytes ?? 0
  }
  if (stored > deps.config.storagePerCompany) throw new ApiError(507, 'COMPANY_STORAGE_FULL')
}

/**
 * The same just before the row of the file is written. Two files at the same moment would both find the last place free,
 * so the second waits here until the first is committed. Two companies may share a number and then wait too.
 */
export async function takeRoom(tx: Tx, deps: Deps, companyId: string, size: number): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`reimbear.storage:${companyId}`}, 0))`)
  await requireRoom(tx, deps, companyId, size)
}
