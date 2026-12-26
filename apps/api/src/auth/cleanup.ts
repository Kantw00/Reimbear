import { and, getTableName, isNull, lt, or, type SQL, sql } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import type { PeriodicTask } from '../background.ts'
import { authUser, emailToken, rateLimit, session, ssoAssertionSeen, ssoFlow } from '../db/auth-schema.ts'
import type { Deps } from '../deps.ts'
import { errorCode } from '../error-code.ts'
import { outboxRow } from '../jobs/outbox.ts'
import type { ErrorLog } from '../jobs/queue.ts'

/** Every time is the database's: servers may disagree on what time it is. */
function hoursAgo(hours: number): SQL<Date> {
  return sql`now() - make_interval(hours => ${hours})`
}

const DAY = 24

/**
 * Deletes, every hour, the identity rows that no longer serve. What a request could still name, such as a session or a
 * link, is kept for a while after its end. Each table that could not be cleaned gets a line of its own in the log, and
 * the others are cleaned all the same.
 */
export function cleanupTask({ authDb }: Deps, log: ErrorLog): PeriodicTask {
  const name = 'clean-up'
  const deletions: { table: PgTable; where: SQL | undefined }[] = [
    {
      table: session,
      where: or(lt(session.revokedAt, hoursAgo(DAY)), lt(session.absoluteExpiresAt, hoursAgo(DAY))),
    },
    { table: ssoFlow, where: lt(ssoFlow.expiresAt, hoursAgo(1)) },
    // An assertion is refused by itself once it has expired, so it need not be remembered any longer.
    { table: ssoAssertionSeen, where: lt(ssoAssertionSeen.expiresAt, sql`now()`) },
    { table: emailToken, where: lt(emailToken.expiresAt, hoursAgo(DAY)) },
    { table: rateLimit, where: lt(rateLimit.windowStart, hoursAgo(DAY)) },
    // A row that was not handed over has no such time, and stays. An email holds its link for as long as its row.
    { table: outboxRow, where: lt(outboxRow.dispatchedAt, hoursAgo(7 * DAY)) },
    // Nobody proved that the address is theirs, and it is free again. What the account had goes with it.
    { table: authUser, where: and(isNull(authUser.emailVerifiedAt), lt(authUser.createdAt, hoursAgo(2 * DAY))) },
  ]

  return {
    name,
    everySeconds: 3600,
    run: async () => {
      for (const { table, where } of deletions) {
        try {
          await authDb.delete(table).where(where)
        } catch (error) {
          log.error({ task: name, table: getTableName(table), code: errorCode(error) }, 'A table could not be cleaned')
        }
      }
    },
  }
}
