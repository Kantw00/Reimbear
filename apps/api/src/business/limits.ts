import { getTableName, type SQL, sql } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import type { RateLimitRule } from '../auth/rate-limit.ts'
import type { Tx } from '../db/client.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'

/**
 * Counts one request against a limit, for a person or a company, and refuses with 429 and `retryAfter` once there were
 * too many. Returns what takes it back. Call it outside every scope, as the limiter asks.
 */
export async function countOne(
  { limiter }: Deps,
  rule: RateLimitRule,
  subject: string,
  code = 'RATE_LIMITED',
): Promise<() => Promise<void>> {
  const { allowed, retryAfter, window } = await limiter.hit(rule, subject)
  if (!allowed) throw new ApiError(429, code, { retryAfter })
  return () => limiter.refund(rule, subject, window)
}

/**
 * Refuses with 409 when there are `most` rows of a table already for this company or person, whom `of` names. Two that
 * are added at the same moment wait for each other here, or both would find the last place free. Call it before the row
 * is written, and before any lock on a report.
 */
export async function requirePlace(
  tx: Tx,
  table: PgTable,
  where: SQL | undefined,
  { of, most, code = 'LIMIT_REACHED' }: { of: string; most: number; code?: string },
): Promise<void> {
  const lock = `reimbear.places:${getTableName(table)}:${of}`
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lock}, 0))`)
  if ((await tx.$count(table, where)) >= most) throw new ApiError(409, code)
}
