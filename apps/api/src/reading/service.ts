import { can, TIME_ZONES } from '@reimbear/core'
import { estimateCost, type KeyCheck } from '@reimbear/reading'
import { and, desc, eq, sql } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { stillAllowed } from '../auth/still-allowed.ts'
import { companyKey, decryptSecret, encryptSecret } from '../crypto/secrets.ts'
import { reading, readingSettings, readingUse } from '../db/accounting-schema.ts'
import type { Tx } from '../db/client.ts'
import { memberView, personSettings } from '../db/expense-schema.ts'
import { recordSettingChange } from '../db/setting-changes.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { notify } from '../notices/notify.ts'
import { differences } from '../settings/change.ts'
import { companyOf } from '../settings/starter.ts'

export type ReadingSettingsRow = typeof readingSettings.$inferSelect
export type ReadingState = ReadingSettingsRow['state']
export type Limits = Pick<ReadingSettingsRow, 'monthlyTokenLimit' | 'dailyPerPerson'>

/** What a company has that never changed anything. The table has the same values by default. */
const DEFAULTS = { state: 'off', keyEnd: null, monthlyTokenLimit: 10_000_000, dailyPerPerson: 50 } as const
const PROVIDER = 'anthropic'
const KEY_CONTEXT = 'reading_settings.key'
const KEY_END = 4
const MONTHS_SHOWN = 12

const REFUSALS: Record<Extract<KeyCheck, { ok: false }>['reason'], string> = {
  'key-refused': 'KEY_REFUSED',
  'no-credit': 'NO_CREDIT',
  'provider-down': 'PROVIDER_DOWN',
}

const ofCompany = (companyId: string) => eq(readingSettings.companyId, companyId)

/** Reads the settings without a lock, for what only looks. */
export async function readingSettingsOf(tx: Tx, companyId: string): Promise<ReadingSettingsRow | undefined> {
  const [row] = await tx.select().from(readingSettings).where(ofCompany(companyId))
  return row
}

/**
 * Makes the other transactions that change the settings, or count in the budget, wait until this one ends. Returns the
 * settings as they are now. Their row is made the first time.
 */
export async function lockReadingSettings(tx: Tx, companyId: string): Promise<ReadingSettingsRow> {
  await tx.insert(readingSettings).values({ companyId }).onConflictDoNothing()
  const [row] = await tx.select().from(readingSettings).where(ofCompany(companyId)).for('update')
  if (!row) throw new Error('The settings of reading could not be read')
  return row
}

/** Whether receipts are read, and why not. With the key of the installation they always are. */
export function stateOf({ config }: Deps, row: { state: ReadingState } | undefined): ReadingState {
  return config.readingApiKey === null ? (row?.state ?? DEFAULTS.state) : 'working'
}

/**
 * How much is read at most. Whoever holds the key of the installation pays for it, and sets the limits: what a company
 * chose for a key of its own does not count then.
 */
export function limitsOf({ config }: Deps, row: Limits | undefined): Limits {
  const { monthlyTokenLimit, dailyPerPerson } = row ?? DEFAULTS
  if (config.readingApiKey === null) return { monthlyTokenLimit, dailyPerPerson }
  return { monthlyTokenLimit: config.readingTokensPerCompany, dailyPerPerson: DEFAULTS.dailyPerPerson }
}

/** The key that a company reads with now, or null when it has none that works. `key` is the key of the company. */
export function readingKeyOf(deps: Deps, key: Buffer, row: ReadingSettingsRow | undefined): string | null {
  if (deps.config.readingApiKey !== null) return deps.config.readingApiKey
  if (row?.state !== 'working' || row.keyEncrypted === null) return null
  return decryptSecret(key, row.keyEncrypted, KEY_CONTEXT)
}

/** The active administrators of a company. */
export async function administratorsOf(tx: Tx, companyId: string): Promise<string[]> {
  const people = await tx
    .select({ userId: memberView.userId })
    .from(memberView)
    .where(and(eq(memberView.companyId, companyId), memberView.active, sql`'admin' = any (${memberView.roles})`))
  return people.map(({ userId }) => userId)
}

/** What a member may know: whether receipts are read and by whom, and the rest for whoever answers for it. */
export async function readingOverview(deps: Deps, member: Member) {
  const { companyId, roles } = member
  return withCompany(deps.db, companyId, async (tx) => {
    const row = await readingSettingsOf(tx, companyId)
    const state = stateOf(deps, row)
    const shown = { on: state === 'working', provider: row?.provider ?? PROVIDER }
    if (!can(roles, 'settings.manage') && !can(roles, 'audit.read')) return shown
    const { keyEnd } = row ?? DEFAULTS
    const isOwn = deps.config.readingApiKey === null
    return {
      ...shown,
      state,
      keyOf: isOwn ? 'company' : 'installation',
      keyEnd: isOwn ? keyEnd : null,
      ...limitsOf(deps, row),
      months: await monthsOf(tx, companyId),
    }
  })
}

/** What the last months took, from the latest. A receipt that was deleted counts by its tokens only. */
async function monthsOf(tx: Tx, companyId: string) {
  const zone = TIME_ZONES[(await companyOf(tx, companyId)).country]
  const count = (state: string) => sql`count(*) filter (where ${reading.state} = ${state})`.mapWith(Number)
  const sum = (column: typeof readingUse.inputTokens | typeof readingUse.outputTokens) =>
    sql`coalesce(sum(${column}), 0)`.mapWith(Number)
  const months = await tx
    .select({
      month: sql<string>`to_char(${readingUse.at} at time zone ${zone}, 'YYYY-MM')`,
      read: count('done'),
      failed: count('failed'),
      inputTokens: sum(readingUse.inputTokens),
      outputTokens: sum(readingUse.outputTokens),
    })
    .from(readingUse)
    .leftJoin(reading, and(eq(reading.companyId, readingUse.companyId), eq(reading.id, readingUse.readingId)))
    .where(eq(readingUse.companyId, companyId))
    .groupBy(sql`1`)
    .orderBy(desc(sql`1`))
    .limit(MONTHS_SHOWN)
  return months.map((month) => ({ ...month, estimatedDollars: estimateCost(month).amount }))
}

/**
 * Tests a key and keeps it, in place of the one before. One that the provider refuses is not kept. When the provider
 * cannot be reached it is kept untested, and the caller is told so with 422 `PROVIDER_DOWN`.
 */
export async function saveKey(deps: Deps, member: Member, apiKey: string): Promise<ReadingState> {
  requireOwnKey(deps)
  const { companyId, userId } = member
  const check = await deps.readerFor({ apiKey }).checkKey()
  if (!check.ok && check.reason !== 'provider-down') throw refusalOf(check)

  const state = check.ok ? 'working' : 'untested'
  const keyEnd = apiKey.slice(-KEY_END)
  await withCompany(deps.db, companyId, async (tx) => {
    const before = await lockReadingSettings(tx, companyId)
    await stillAllowed(tx, member, 'settings.manage')
    const key = await companyKey(tx, deps.config.secretKey, companyId)
    const now = new Date()
    await tx
      .update(readingSettings)
      .set({
        keyEncrypted: encryptSecret(key, apiKey, KEY_CONTEXT),
        keyEnd,
        state,
        setBy: userId,
        setAt: now,
        testedAt: check.ok ? now : null,
      })
      .where(ofCompany(companyId))
    // Whoever did it is told too: it may have been someone else, with their session.
    await notify(tx, deps, {
      companyId,
      kind: 'reading-key-changed',
      to: await administratorsOf(tx, companyId),
      actorId: userId,
      includeActor: true,
    })
    await recordSettingChange(tx, deps, {
      companyId,
      actorId: userId,
      area: 'reading',
      before: before.keyEnd === null ? null : { keyEnd: before.keyEnd },
      after: { keyEnd },
    })
  })
  deps.outbox.dispatchSoon()
  if (!check.ok) throw refusalOf(check)
  return state
}

/** Asks the provider whether it takes the key of the company, and starts or stops the reading accordingly. */
export async function testKey(deps: Deps, member: Member): Promise<ReadingState> {
  requireOwnKey(deps)
  const { companyId, userId } = member
  const { apiKey, tested } = await withCompany(deps.db, companyId, async (tx) => {
    const tested = (await readingSettingsOf(tx, companyId))?.keyEncrypted
    if (!tested) throw new ApiError(409, 'READING_KEY_MISSING')
    const key = await companyKey(tx, deps.config.secretKey, companyId)
    return { apiKey: decryptSecret(key, tested, KEY_CONTEXT), tested }
  })
  const check = await deps.readerFor({ apiKey }).checkKey()
  // It says nothing of the key.
  if (!check.ok && check.reason === 'provider-down') throw refusalOf(check)

  await withCompany(deps.db, companyId, async (tx) => {
    const row = await lockReadingSettings(tx, companyId)
    await stillAllowed(tx, member, 'settings.manage')
    if (row.keyEncrypted !== tested) throw new ApiError(409, 'CHANGED_MEANWHILE')
    if (check.ok) {
      await tx.update(readingSettings).set({ state: 'working', testedAt: new Date() }).where(ofCompany(companyId))
    } else if (check.reason !== 'provider-down') {
      await stopReading(tx, deps, row, { reason: check.reason, usedKey: tested, actorId: userId })
    }
  })
  deps.outbox.dispatchSoon()
  if (!check.ok) throw refusalOf(check)
  return 'working'
}

/**
 * Writes that the provider refuses the key `usedKey`, as it is stored, or that its account has no credit. The company
 * reads nothing more until a key works. The administrators are told when it was reading until now, so once. A key that
 * was replaced meanwhile is another one, and stays. `row` was read under the lock.
 */
export async function stopReading(
  tx: Tx,
  deps: Deps,
  row: ReadingSettingsRow,
  { reason, usedKey, actorId }: { reason: 'key-refused' | 'no-credit'; usedKey: string; actorId: string | null },
): Promise<void> {
  const { companyId } = row
  const state = reason === 'key-refused' ? 'refused' : 'no-credit'
  if (row.keyEncrypted !== usedKey || row.state === state) return
  await tx.update(readingSettings).set({ state, testedAt: new Date() }).where(ofCompany(companyId))
  if (row.state === 'working') {
    const to = await administratorsOf(tx, companyId)
    await notify(tx, deps, { companyId, kind: 'reading-stopped', to, actorId })
  }
  await deps.audit.recordEvent(tx, { companyId, actorId, action: 'reading.refused', data: { reason } })
}

/** Forgets the key of the company. What waits to be read is typed by hand. */
export async function removeKey(deps: Deps, member: Member): Promise<ReadingState> {
  requireOwnKey(deps)
  const { companyId, userId } = member
  await withCompany(deps.db, companyId, async (tx) => {
    const { keyEnd } = await lockReadingSettings(tx, companyId)
    await stillAllowed(tx, member, 'settings.manage')
    if (keyEnd === null) return
    await tx
      .update(readingSettings)
      .set({ keyEncrypted: null, keyEnd: null, state: 'off', setBy: userId, setAt: new Date(), testedAt: null })
      .where(ofCompany(companyId))
    const change = { area: 'reading' as const, before: { keyEnd }, after: null }
    await recordSettingChange(tx, deps, { companyId, actorId: userId, ...change })
  })
  return 'off'
}

export async function changeLimits(
  deps: Deps,
  member: Member,
  sent: { [K in keyof Limits]?: Limits[K] | undefined },
): Promise<ReadingState> {
  requireOwnKey(deps)
  const { companyId, userId } = member
  return withCompany(deps.db, companyId, async (tx) => {
    const row = await lockReadingSettings(tx, companyId)
    await stillAllowed(tx, member, 'settings.manage')
    const { monthlyTokenLimit, dailyPerPerson } = row
    const change = differences<Limits>({ monthlyTokenLimit, dailyPerPerson }, sent)
    if (change) {
      await tx.update(readingSettings).set(change.after).where(ofCompany(companyId))
      await recordSettingChange(tx, deps, { companyId, actorId: userId, area: 'reading', ...change })
    }
    return stateOf(deps, row)
  })
}

/** Remembers that a person was told who receives the images of their receipts. The first time counts. */
export async function markSeen(deps: Deps, { companyId, userId }: Member): Promise<void> {
  await withCompany(deps.db, companyId, async (tx) => {
    await tx
      .insert(personSettings)
      .values({ companyId, userId, readingSeenAt: new Date() })
      .onConflictDoUpdate({
        target: [personSettings.companyId, personSettings.userId],
        set: { readingSeenAt: sql`coalesce(${personSettings.readingSeenAt}, excluded.reading_seen_at)` },
      })
  })
}

export async function hasSeen(tx: Tx, companyId: string, userId: string): Promise<boolean> {
  const [person] = await tx
    .select({ seenAt: personSettings.readingSeenAt })
    .from(personSettings)
    .where(and(eq(personSettings.companyId, companyId), eq(personSettings.userId, userId)))
  return person !== undefined && person.seenAt !== null
}

/** Where the operator holds the key, a company has none to change, and no limit either. */
function requireOwnKey({ config }: Deps): void {
  if (config.readingApiKey !== null) throw new ApiError(409, 'READING_KEY_OF_INSTALLATION')
}

function refusalOf({ reason }: Extract<KeyCheck, { ok: false }>): ApiError {
  return new ApiError(422, REFUSALS[reason])
}
