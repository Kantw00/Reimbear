import { and, eq, gt, isNull, sql } from 'drizzle-orm'
import { membership } from '../db/auth-schema.ts'
import type { Tx } from '../db/client.ts'
import { auditEvent } from '../db/schema.ts'
import { lockCompany, withCompany, withPerson } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { raiseAlert } from './alerts.ts'

/**
 * Handles what happened to the account of a person, which the outbox holds until then. An account belongs to no
 * company, so the event goes to the activity log of every company that the person is a member of.
 *
 * Each company has a transaction of its own. When one fails, the work is done again for all of them, and the others can
 * record the event twice: a log may say more than what happened, never less.
 */
export function registerAccountEvents(deps: Deps): void {
  const { authDb, audit, outbox } = deps

  outbox.handle('account-event', async ({ userId, action, data = {} }) => {
    const companies = await withPerson(authDb, userId, (tx) =>
      tx
        .select({ id: membership.companyId })
        .from(membership)
        .where(and(eq(membership.userId, userId), isNull(membership.removedAt))),
    )
    const event = { actorId: userId, action: `account.${action}`, targetId: userId, data }
    for (const { id: companyId } of companies) {
      await withCompany(authDb, companyId, async (tx) => {
        if (action === 'sign-in.repeated-failures') {
          // Another server can be telling the same company. This waits for it, and then sees its event.
          await lockCompany(tx, companyId)
          if (await wasRecordedToday(tx, { companyId, ...event })) return
          await raiseAlert(tx, outbox, { companyId, kind: 'repeated-failures' })
        }
        await audit.recordEvent(tx, { companyId, ...event })
      })
    }
    outbox.dispatchSoon()
  })
}

/**
 * Whether the log of the company already holds this event about this person, from the last 24 hours. Anyone can type
 * wrong passwords for an address that they know, and must not be able to fill the log and the mailboxes of a company.
 */
async function wasRecordedToday(
  tx: Tx,
  event: { companyId: string; action: string; targetId: string },
): Promise<boolean> {
  const [recorded] = await tx
    .select({ seq: auditEvent.seq })
    .from(auditEvent)
    .where(
      and(
        eq(auditEvent.companyId, event.companyId),
        eq(auditEvent.action, event.action),
        eq(auditEvent.targetId, event.targetId),
        gt(auditEvent.occurredAt, sql`now() - interval '24 hours'`),
      ),
    )
    .limit(1)
  return recorded !== undefined
}
