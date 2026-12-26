import { canApprove, type Role } from './roles.ts'

/** Someone of the company. The days of an absence are written YYYY-MM-DD, and both are part of it. */
export type Colleague = {
  userId: string
  active: boolean
  roles: readonly Role[]
  managerId: string | null
  substitute: { userId: string; from: string; until: string } | null
}

/**
 * Who can approve a report now. `actingFor` is the absent person that a substitute replaces. With `fallback`, the
 * person who should decide cannot, and everyone who can approve is asked; an empty list means that nobody can.
 *
 * The answer is calculated at each question and never stored, so that a change of manager, a role taken away or an
 * absence counts at once.
 */
export function approversOf(input: {
  ownerId: string
  level: 1 | 2
  today: string
  secondApproverId: string | null
  otherLevelApproverId: string | null
  colleagues: readonly Colleague[]
}): { approvers: { userId: string; actingFor: string | null }[]; fallback: boolean } {
  const { ownerId, level, today, secondApproverId, otherLevelApproverId, colleagues } = input
  const valid = colleagues.filter(
    ({ userId, active, roles }) =>
      active && userId !== otherLevelApproverId && canApprove({ roles, actorId: userId, ownerId }),
  )

  const managerId = colleagues.find(({ userId }) => userId === ownerId)?.managerId ?? null
  const decidingId = level === 1 ? managerId : secondApproverId
  const deciding = valid.find(({ userId }) => userId === decidingId)
  // Without the right to decide, a person has none to lend: an owner would otherwise approve through their substitute.
  if (!deciding) return { approvers: valid.map(({ userId }) => ({ userId, actingFor: null })), fallback: true }

  const approvers: { userId: string; actingFor: string | null }[] = [{ userId: deciding.userId, actingFor: null }]
  // Someone who replaces themself changes nothing, and must not be asked twice.
  const substitute = deciding.substitute?.userId === deciding.userId ? null : deciding.substitute
  // Days written YYYY-MM-DD sort as texts.
  const absent = substitute !== null && substitute.from <= today && today <= substitute.until
  if (absent && valid.some(({ userId }) => userId === substitute.userId)) {
    approvers.push({ userId: substitute.userId, actingFor: deciding.userId })
  }
  return { approvers, fallback: false }
}
