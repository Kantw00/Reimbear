import { can, todayIn } from '@reimbear/core'
import type { KeyCheck } from '@reimbear/maps'
import { and, eq, lt, sql } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { stillAllowed } from '../auth/still-allowed.ts'
import { companyKey, decryptSecret, encryptSecret } from '../crypto/secrets.ts'
import type { Tx } from '../db/client.ts'
import { mapsSettings, mapsUse } from '../db/expense-schema.ts'
import { recordSettingChange } from '../db/setting-changes.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { notify } from '../notices/notify.ts'
import { administratorsOf } from '../reading/service.ts'
import { companyOf } from '../settings/starter.ts'

export type MapsSettingsRow = typeof mapsSettings.$inferSelect
export type MapsState = MapsSettingsRow['state']

/** Who finds the addresses and measures the ways, as people are told before a company has a key. */
const PROVIDER = 'Geoapify'
const KEY_CONTEXT = 'maps_settings.key'
const KEY_END = 4

const REFUSALS: Record<Extract<KeyCheck, { ok: false }>['reason'], string> = {
  'key-refused': 'MAPS_KEY_REFUSED',
  limit: 'MAPS_LIMIT',
  down: 'MAPS_DOWN',
}

const ofCompany = (companyId: string) => eq(mapsSettings.companyId, companyId)

/** Reads the settings without a lock, for what only looks. */
export async function mapsSettingsOf(tx: Tx, companyId: string): Promise<MapsSettingsRow | undefined> {
  const [row] = await tx.select().from(mapsSettings).where(ofCompany(companyId))
  return row
}

/** Makes the other changes of the settings wait until this transaction ends. Their row is made the first time. */
export async function lockMapsSettings(tx: Tx, companyId: string): Promise<MapsSettingsRow> {
  await tx.insert(mapsSettings).values({ companyId }).onConflictDoNothing()
  const [row] = await tx.select().from(mapsSettings).where(ofCompany(companyId)).for('update')
  if (!row) throw new Error('The settings of the measured distances could not be read')
  return row
}

/** Whether distances are measured, and why not. With the key of the installation they always are. */
export function mapsStateOf({ config }: Deps, row: { state: MapsState } | undefined): MapsState {
  return config.mapsApiKey === null ? (row?.state ?? 'off') : 'working'
}

/** The key that a company asks with now, or null when it has none that works. `key` is the key of the company. */
export function mapsKeyOf(deps: Deps, key: Buffer, row: MapsSettingsRow | undefined): string | null {
  if (deps.config.mapsApiKey !== null) return deps.config.mapsApiKey
  if (row?.state !== 'working' || row.keyEncrypted === null) return null
  return decryptSecret(key, row.keyEncrypted, KEY_CONTEXT)
}

/** What a member may know: whether distances are measured and by whom, and the rest for whoever answers for it. */
export async function mapsOverview(deps: Deps, { companyId, roles }: Member) {
  return withCompany(deps.db, companyId, async (tx) => {
    const row = await mapsSettingsOf(tx, companyId)
    const state = mapsStateOf(deps, row)
    const shown = { on: state === 'working', provider: PROVIDER }
    if (!can(roles, 'settings.manage') && !can(roles, 'audit.read')) return shown
    const isOwn = deps.config.mapsApiKey === null
    const [today] = await tx
      .select({ requests: mapsUse.requests })
      .from(mapsUse)
      .where(and(eq(mapsUse.companyId, companyId), eq(mapsUse.day, await dayOf(tx, companyId))))
    return {
      ...shown,
      state,
      keyOf: isOwn ? 'company' : 'installation',
      keyEnd: isOwn ? (row?.keyEnd ?? null) : null,
      requestsToday: today?.requests ?? 0,
      dailyRequests: dailyRequestsOf(deps),
    }
  })
}

/** Whoever holds the key of the installation shares it out. With a key of its own, the limit is that of the provider. */
const dailyRequestsOf = ({ config }: Deps) => (config.mapsApiKey === null ? null : config.mapsRequestsPerCompany)

async function dayOf(tx: Tx, companyId: string): Promise<string> {
  return todayIn((await companyOf(tx, companyId)).timeZone, new Date())
}

/** Counts one request in the day of the company, or refuses it when the day is used up. It says nothing of whose. */
export async function countRequest(tx: Tx, deps: Deps, companyId: string): Promise<void> {
  const limit = dailyRequestsOf(deps)
  const counted = await tx
    .insert(mapsUse)
    .values({ companyId, day: await dayOf(tx, companyId), requests: 1 })
    .onConflictDoUpdate({
      target: [mapsUse.companyId, mapsUse.day],
      set: { requests: sql`${mapsUse.requests} + 1` },
      ...(limit !== null && { setWhere: lt(mapsUse.requests, limit) }),
    })
    .returning({ day: mapsUse.day })
  if (counted.length === 0) throw new ApiError(422, 'MAPS_LIMIT')
}

/** Asks the provider whether it takes a key, which counts as any other request. */
async function check(deps: Deps, companyId: string, apiKey: string): Promise<KeyCheck> {
  await withCompany(deps.db, companyId, (tx) => countRequest(tx, deps, companyId))
  return deps.mapsFor({ apiKey }).checkKey()
}

/**
 * Tests a key and keeps it, in place of the one before. One that the provider refuses is not kept, nor one that has
 * used up its day. When the provider cannot be reached it is kept untested, and the caller is told so with 422
 * `MAPS_DOWN`.
 */
export async function saveKey(deps: Deps, member: Member, apiKey: string): Promise<MapsState> {
  requireOwnKey(deps)
  const { companyId, userId } = member
  const checked = await check(deps, companyId, apiKey)
  if (!checked.ok && checked.reason !== 'down') throw refusalOf(checked)

  const state = checked.ok ? 'working' : 'untested'
  const keyEnd = apiKey.slice(-KEY_END)
  await withCompany(deps.db, companyId, async (tx) => {
    const before = await lockMapsSettings(tx, companyId)
    await stillAllowed(tx, member, 'settings.manage')
    const key = await companyKey(tx, deps.config.secretKey, companyId)
    const now = new Date()
    await tx
      .update(mapsSettings)
      .set({
        keyEncrypted: encryptSecret(key, apiKey, KEY_CONTEXT),
        keyEnd,
        state,
        setBy: userId,
        setAt: now,
        testedAt: checked.ok ? now : null,
      })
      .where(ofCompany(companyId))
    // Whoever did it is told too: it may have been someone else, with their session.
    await notify(tx, deps, {
      companyId,
      kind: 'maps-key-changed',
      to: await administratorsOf(tx, companyId),
      actorId: userId,
      includeActor: true,
    })
    await recordSettingChange(tx, deps, {
      companyId,
      actorId: userId,
      area: 'maps',
      before: before.keyEnd === null ? null : { keyEnd: before.keyEnd },
      after: { keyEnd },
    })
  })
  deps.outbox.dispatchSoon()
  if (!checked.ok) throw refusalOf(checked)
  return state
}

/** Asks the provider whether it takes the key of the company, and starts or stops the measuring accordingly. */
export async function testKey(deps: Deps, member: Member): Promise<MapsState> {
  requireOwnKey(deps)
  const { companyId, userId } = member
  const { apiKey, tested } = await withCompany(deps.db, companyId, async (tx) => {
    const tested = (await mapsSettingsOf(tx, companyId))?.keyEncrypted
    if (!tested) throw new ApiError(409, 'MAPS_KEY_MISSING')
    const key = await companyKey(tx, deps.config.secretKey, companyId)
    return { apiKey: decryptSecret(key, tested, KEY_CONTEXT), tested }
  })
  const checked = await check(deps, companyId, apiKey)
  // Neither says anything of the key.
  if (!checked.ok && checked.reason !== 'key-refused') throw refusalOf(checked)

  await withCompany(deps.db, companyId, async (tx) => {
    const row = await lockMapsSettings(tx, companyId)
    await stillAllowed(tx, member, 'settings.manage')
    if (row.keyEncrypted !== tested) throw new ApiError(409, 'CHANGED_MEANWHILE')
    if (checked.ok) {
      await tx.update(mapsSettings).set({ state: 'working', testedAt: new Date() }).where(ofCompany(companyId))
    } else {
      await stopMeasuring(tx, deps, row, { usedKey: tested, actorId: userId })
    }
  })
  deps.outbox.dispatchSoon()
  if (!checked.ok) throw refusalOf(checked)
  return 'working'
}

/**
 * Writes that the provider refuses the key `usedKey`, as it is stored. Nothing is measured for the company until a key
 * works. The administrators are told when it was measuring until now, so once. A key that was replaced meanwhile is
 * another one, and stays. `row` was read under the lock.
 */
export async function stopMeasuring(
  tx: Tx,
  deps: Deps,
  row: MapsSettingsRow,
  { usedKey, actorId }: { usedKey: string; actorId: string | null },
): Promise<void> {
  const { companyId } = row
  if (row.keyEncrypted !== usedKey || row.state === 'refused') return
  await tx.update(mapsSettings).set({ state: 'refused', testedAt: new Date() }).where(ofCompany(companyId))
  if (row.state === 'working') {
    const to = await administratorsOf(tx, companyId)
    await notify(tx, deps, { companyId, kind: 'maps-stopped', to, actorId })
  }
  await deps.audit.recordEvent(tx, { companyId, actorId, action: 'maps.refused' })
}

/** Forgets the key of the company. Distances are typed by hand again. */
export async function removeKey(deps: Deps, member: Member): Promise<MapsState> {
  requireOwnKey(deps)
  const { companyId, userId } = member
  await withCompany(deps.db, companyId, async (tx) => {
    const { keyEnd } = await lockMapsSettings(tx, companyId)
    await stillAllowed(tx, member, 'settings.manage')
    if (keyEnd === null) return
    await tx
      .update(mapsSettings)
      .set({ keyEncrypted: null, keyEnd: null, state: 'off', setBy: userId, setAt: new Date(), testedAt: null })
      .where(ofCompany(companyId))
    const change = { area: 'maps' as const, before: { keyEnd }, after: null }
    await recordSettingChange(tx, deps, { companyId, actorId: userId, ...change })
  })
  return 'off'
}

/** Where the operator holds the key, a company has none to change. */
function requireOwnKey({ config }: Deps): void {
  if (config.mapsApiKey !== null) throw new ApiError(409, 'MAPS_KEY_OF_INSTALLATION')
}

function refusalOf({ reason }: Extract<KeyCheck, { ok: false }>): ApiError {
  return new ApiError(422, REFUSALS[reason])
}
