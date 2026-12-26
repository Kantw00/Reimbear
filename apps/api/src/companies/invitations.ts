import type { Role } from '@reimbear/core'
import { and, eq, gt, isNotNull, isNull, sql } from 'drizzle-orm'
import { authUser, invitation, membership } from '../db/auth-schema.ts'
import type { Tx } from '../db/client.ts'
import type { Deps } from '../deps.ts'
import { raiseAlert } from '../security/alerts.ts'
import { enterTeam } from './team-entry.ts'

const isPending = and(isNull(invitation.acceptedAt), isNull(invitation.revokedAt), gt(invitation.expiresAt, sql`now()`))

/**
 * The invitation that an address, in the form that `parseEmail` calls `normalized`, can still accept in the company of
 * `tx`, or null. The database keeps at most one.
 */
export async function pendingInvitation(tx: Tx, normalized: string): Promise<{ id: string; roles: Role[] } | null> {
  const [pending] = await tx
    .select({ id: invitation.id, roles: invitation.roles })
    .from(invitation)
    .where(and(eq(invitation.emailNormalized, normalized), isPending))
  return pending ?? null
}

/**
 * Makes a person a member with the roles of an invitation, or returns null when it was used, revoked or expired. This is
 * the only code that makes a member from an invitation. A member who was removed comes back with the invited roles
 * alone, and enters a team like a new person: the event names it, or null for none. Someone who is a member already
 * keeps the roles and the team that they have: only an administrator changes those.
 *
 * The caller has checked that the person owns the invited address. This throws, and the transaction must then be undone,
 * when the account never verified its address, or has another one than the invitation. Only `vouchedAddress` may differ
 * from that of the account: the address that a provider of the company gives, in a verified domain, for a person whom it
 * knows. The caller has also checked that no other verified account has that address. The account keeps its own, because
 * that provider has no say about it outside the company. Call it last in the `withCompany` transaction of the company:
 * it ends with the event.
 */
export async function takeInvitation(
  tx: Tx,
  deps: Deps,
  input: { companyId: string; invitationId: string; userId: string; vouchedAddress?: string },
): Promise<{ memberId: string; roles: Role[] } | null> {
  const { companyId, invitationId, userId, vouchedAddress } = input
  const [taken] = await tx
    .update(invitation)
    .set({ acceptedAt: sql`now()`, acceptedBy: userId })
    .where(and(eq(invitation.id, invitationId), isPending))
    .returning({ roles: invitation.roles, invited: invitation.emailNormalized, teamId: invitation.teamId })
  if (!taken) return null

  // The invitation now refers to the account, so the account keeps its address until the transaction ends.
  const [account] = await tx
    .select({ address: authUser.emailNormalized, verifiedAt: authUser.emailVerifiedAt })
    .from(authUser)
    .where(eq(authUser.id, userId))
  if (!account?.verifiedAt) throw new Error('The address of the account was never verified')
  const addresses = [account.address, vouchedAddress]
  if (!addresses.includes(taken.invited)) throw new Error('The invitation is for another address')

  const asMember = { memberId: membership.id, roles: membership.roles }
  const [joined] = await tx
    .insert(membership)
    .values({ companyId, userId, roles: taken.roles, origin: 'invitation' })
    .onConflictDoUpdate({
      target: [membership.companyId, membership.userId],
      set: { roles: taken.roles, origin: 'invitation', removedAt: null },
      setWhere: isNotNull(membership.removedAt),
    })
    .returning(asMember)
  const entered = joined && { teamId: await enterTeam(tx, { companyId, userId, teamId: taken.teamId }) }
  if (joined?.roles.includes('admin')) await raiseAlert(tx, deps.outbox, { companyId, kind: 'admin-added' })

  const [member] = joined
    ? [joined]
    : await tx
        .select(asMember)
        .from(membership)
        .where(and(eq(membership.companyId, companyId), eq(membership.userId, userId)))
  if (!member) throw new Error('The member of an invitation was not found')
  await deps.audit.recordEvent(tx, {
    companyId,
    actorId: userId,
    action: 'invitation.accepted',
    targetId: invitationId,
    data: { ...member, ...entered },
  })
  return member
}
