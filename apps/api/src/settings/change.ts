import { isDeepStrictEqual } from 'node:util'
import { and, eq, isNull } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { type Rule, stillAllowed } from '../auth/still-allowed.ts'
import type { Tx } from '../db/client.ts'
import { accountingSettings, memberView, settingChange } from '../db/expense-schema.ts'
import type { SettingArea } from '../db/setting-changes.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { notify } from '../notices/notify.ts'
import { type CompanySettings, companyOf, type StoredSettings, settingsOf } from './starter.ts'

/** The settings that a change starts from, read under the lock. */
export type Current = { stored: StoredSettings; company: CompanySettings }

/**
 * Runs a change of the settings of a company in one transaction. The changes of a company wait for each other on the
 * row of its settings, so what `change` reads first is still true when it writes: a name that is free stays free.
 *
 * The guard read the roles before the transaction began, and they can have been taken away since. They are read again
 * under the lock and once the change is recorded, and `allowed` decides on them. `before` runs ahead of the lock, for a
 * change that also writes to what others lock before the settings.
 */
export async function changeSettings<T>(
  deps: Deps,
  member: Member,
  allowed: Rule,
  change: (tx: Tx, current: Current) => Promise<T>,
  before?: (tx: Tx, company: CompanySettings) => Promise<void>,
): Promise<T> {
  const { companyId } = member
  const result = await withCompany(deps.db, companyId, async (tx) => {
    const company = await companyOf(tx, companyId)
    await settingsOf(tx, company)
    await before?.(tx, company)
    const [stored] = await tx
      .select()
      .from(accountingSettings)
      .where(eq(accountingSettings.companyId, companyId))
      .for('no key update')
    if (!stored) throw new Error('The accounting settings were not found')
    await stillAllowed(tx, member, allowed)
    const changed = await change(tx, { stored, company: await companyOf(tx, companyId) })
    // What records the change is last, and may have waited for the activity log.
    await stillAllowed(tx, member, allowed)
    return changed
  })
  deps.outbox.dispatchSoon()
  return result
}

/**
 * The fields that a request changes, before and after, or null when it changes none. A field that is undefined was not
 * sent.
 */
export function differences<T extends object>(
  current: T,
  sent: { [K in keyof T]?: T[K] | undefined },
): { before: Partial<T>; after: Partial<T> } | null {
  const keys = (Object.keys(sent) as (keyof T)[]).filter(
    (key) => sent[key] !== undefined && !isDeepStrictEqual(sent[key], current[key]),
  )
  if (keys.length === 0) return null
  const pick = (from: { [K in keyof T]?: T[K] | undefined }) =>
    Object.fromEntries(keys.map((key) => [key, from[key]])) as Partial<T>
  return { before: pick(current), after: pick(sent) }
}

/**
 * Whether the member already made the object with this id, which a request that is sent again finds. `isThere` says
 * whether the company has the id. Nobody made what a company starts with, and who made the rest is in the history of
 * the settings. Throws 409 `ID_ALREADY_USED` when it is not the member.
 */
export async function wasMadeBy(
  tx: Tx,
  { companyId, userId }: Member,
  object: { area: SettingArea; id: string; isThere: boolean },
): Promise<boolean> {
  if (!object.isThere) return false
  const [made] = await tx
    .select({ id: settingChange.id })
    .from(settingChange)
    .where(
      and(
        eq(settingChange.companyId, companyId),
        eq(settingChange.area, object.area),
        eq(settingChange.targetId, object.id),
        eq(settingChange.actorId, userId),
        isNull(settingChange.before),
      ),
    )
    .limit(1)
  if (!made) throw new ApiError(409, 'ID_ALREADY_USED')
  return true
}

/**
 * Tells the other administrators and the accountants that who approves, or what is refused, has changed. Call it before
 * the change is recorded: an event is always the last write of its transaction.
 */
export async function tellApprovalRulesChanged(tx: Tx, deps: Deps, { companyId, userId }: Member): Promise<void> {
  const people = await tx
    .select({ userId: memberView.userId, roles: memberView.roles })
    .from(memberView)
    .where(and(eq(memberView.companyId, companyId), eq(memberView.active, true)))
  const to = people.filter(({ roles }) => roles.includes('admin') || roles.includes('accountant'))
  await notify(tx, deps, {
    companyId,
    kind: 'approval-rules-changed',
    to: to.map((person) => person.userId),
    actorId: userId,
  })
}
