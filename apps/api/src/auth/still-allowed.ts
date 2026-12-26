import { can, type Permission } from '@reimbear/core'
import { and, eq } from 'drizzle-orm'
import type { Tx } from '../db/client.ts'
import { memberView } from '../db/expense-schema.ts'
import { ApiError } from '../errors.ts'
import type { Member } from './guard.ts'

/** Decides on more than one permission, each of which `may` answers for. */
export type Rule = (may: (permission: Permission) => boolean) => boolean

/**
 * Refuses, as the guard would, someone who was removed from the company or lost the right since the guard let the
 * request through: a request can even be made to wait for that.
 *
 * Every change that gives or takes rights, access or money calls it in its own `withCompany` transaction, right after
 * the lock that makes the changes of the same thing wait: `lockCompany`, or the row that is changed. Before the lock,
 * the roles can still be taken away while the change waits. It is for both roles of the database that serve requests.
 *
 * `recordEvent` waits too, for the other changes of the company. A change that gives access or money calls this once more
 * after it: whatever took the right away has recorded its own event, so it is committed by then, or comes after.
 */
export async function stillAllowed(
  tx: Tx,
  { companyId, userId }: Pick<Member, 'companyId' | 'userId'>,
  needed: Permission | Rule,
): Promise<void> {
  const [found] = await tx
    .select({ roles: memberView.roles })
    .from(memberView)
    .where(and(eq(memberView.companyId, companyId), eq(memberView.userId, userId), eq(memberView.active, true)))
  if (!found) throw new ApiError(404, 'NOT_FOUND')
  const may = (permission: Permission) => can(found.roles, permission)
  if (!(typeof needed === 'function' ? needed(may) : may(needed))) throw new ApiError(403, 'FORBIDDEN')
}
