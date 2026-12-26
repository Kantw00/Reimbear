import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { authCompany, authUser, membership } from '../db/auth-schema.ts'
import type { Tx } from '../db/client.ts'
import type { Outbox } from '../jobs/outbox.ts'

/** What the administrators of a company are told about at once, by email. */
export type AlertKind = 'admin-added' | 'admin-removed' | 'sso-changed' | 'emergency-access' | 'repeated-failures'

/**
 * Tells everyone who administers the company at this moment, and the person `alsoTo` if one is given, each in their
 * language. `tx` is the `withCompany` transaction of the change, and the change comes before this call.
 *
 * The emails are written with the change. Whoever caused it can no longer take a recipient away, and an alert is lost
 * only if the change is undone.
 */
export async function raiseAlert(
  tx: Tx,
  outbox: Outbox,
  alert: { companyId: string; kind: AlertKind; alsoTo?: string },
): Promise<void> {
  const { companyId, kind, alsoTo } = alert
  const administrators = tx
    .select({ userId: membership.userId })
    .from(membership)
    .where(
      and(eq(membership.companyId, companyId), isNull(membership.removedAt), sql`'admin' = any (${membership.roles})`),
    )
  const recipients = await tx
    .select({ to: authUser.email, locale: authUser.locale, companyName: authCompany.name })
    .from(authUser)
    .innerJoin(authCompany, eq(authCompany.id, companyId))
    .where(or(inArray(authUser.id, administrators), alsoTo === undefined ? undefined : eq(authUser.id, alsoTo)))
  for (const { to, locale, companyName } of recipients) {
    await outbox.queueEmail(tx, { to, locale, template: `alert-${kind}`, data: { companyName } })
  }
}
