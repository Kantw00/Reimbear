import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { type Adjustment, companyTheme, type Look, parseLook, type Theme } from '@reimbear/theme'
import { and, desc, eq, inArray, notInArray, sql } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import type { RateLimitRule } from '../auth/rate-limit.ts'
import { stillAllowed } from '../auth/still-allowed.ts'
import { countOne } from '../business/limits.ts'
import { companyKey } from '../crypto/secrets.ts'
import { companyLook, lookAsset } from '../db/accounting-schema.ts'
import { authCompany } from '../db/auth-schema.ts'
import type { Tx } from '../db/client.ts'
import { fileRemoval } from '../db/expense-schema.ts'
import { canonicalUuid } from '../db/uuid.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { openBytes, sealBytes } from '../files/cipher.ts'
import { requireRoom, takeRoom } from '../files/room.ts'
import { FileMissing, newObjectKey, StorageFull } from '../files/store.ts'
import { sniffType } from '../preview/render.ts'

export type AssetKind = (typeof lookAsset.$inferSelect)['kind']

/** The room that each image has, in pixels. A larger one is made smaller, and none is made larger. */
const ASSET_BOXES: Record<AssetKind, { maxWidth: number; maxHeight: number }> = {
  'logo-light': { maxWidth: 600, maxHeight: 160 },
  'logo-dark': { maxWidth: 600, maxHeight: 160 },
  icon: { maxWidth: 512, maxHeight: 512 },
  welcome: { maxWidth: 1600, maxHeight: 1200 },
}

export const ASSET_KINDS = Object.keys(ASSET_BOXES) as AssetKind[]

/** How many images a company sends, and how many it keeps that are in no look: far more than one look is tried with. */
const IMAGES: RateLimitRule = { name: 'look:image', max: 60, windowSeconds: 3_600 }
const MOST_UNUSED = 10

/** The id of the image of each kind, or null where the company has none. */
export type LookAssets = Record<AssetKind, string | null>

/** A look with its images, as a draft and a published look are stored. */
export type FullLook = Look & { assets: LookAssets }

const NO_ASSETS: LookAssets = { 'logo-light': null, 'logo-dark': null, icon: null, welcome: null }

/** What a company has that has chosen nothing: the look of Reimbear. */
const DEFAULT_LOOK: FullLook = {
  name: null,
  primary: null,
  accent: null,
  welcome: null,
  footer: null,
  showBear: true,
  assets: NO_ASSETS,
}

/** Reads a look that the database holds. */
function storedLook(value: unknown): FullLook {
  const { assets, ...look } = value as { assets?: Partial<LookAssets> }
  return { ...parseLook(look), assets: { ...NO_ASSETS, ...assets } }
}

function idsOf({ assets }: FullLook): string[] {
  return Object.values(assets).filter((id) => id !== null)
}

/** What an administrator works on, with the colours that are hard to read and what takes their place. */
export type Draft = { draft: FullLook; adjusted: Adjustment[] }

const asDraft = (draft: FullLook): Draft => ({ draft, adjusted: companyTheme(draft).adjusted })

export async function readDraft({ db }: Deps, companyId: string): Promise<Draft> {
  const row = await withCompany(db, companyId, (tx) => lookRow(tx, companyId))
  return asDraft(row?.draft == null ? DEFAULT_LOOK : storedLook(row.draft))
}

/** Replaces the draft. Throws `LookRefused` for a value that no look can have. */
export async function saveDraft({ db }: Deps, member: Member, { assets, ...typed }: FullLook): Promise<Draft> {
  const { companyId } = member
  const look = parseLook(typed)
  return await withCompany(db, companyId, async (tx) => {
    const { published } = await lockLook(tx, member)
    const draft = { ...look, assets: await ownAssets(tx, companyId, assets) }
    await tx.update(companyLook).set({ draft }).where(eq(companyLook.companyId, companyId))
    await giveUpUnusedAssets(tx, { companyId, draft, published }, MOST_UNUSED)
    return asDraft(draft)
  })
}

/** The same images, with their ids as the database writes them. Refuses one that is not of the company or its kind. */
async function ownAssets(tx: Tx, companyId: string, assets: LookAssets): Promise<LookAssets> {
  const own = { ...NO_ASSETS }
  for (const kind of ASSET_KINDS) {
    const id = assets[kind]
    if (id === null) continue
    const [found] = await tx
      .select({ id: lookAsset.id })
      .from(lookAsset)
      .where(and(eq(lookAsset.companyId, companyId), eq(lookAsset.id, id), eq(lookAsset.kind, kind)))
    if (!found) throw new ApiError(422, 'UNKNOWN_IMAGE')
    own[kind] = found.id
  }
  return own
}

async function lookRow(tx: Tx, companyId: string) {
  const [row] = await tx.select().from(companyLook).where(eq(companyLook.companyId, companyId))
  return row
}

/**
 * Makes the other changes to the look of this company wait until this transaction ends, and returns the look as it is
 * now. Its row is made the first time. Every change starts with it.
 *
 * It refuses a member who may no longer change the look. The guard decided before the body of the request was read, and
 * a sender can hold the body back until long after the right was taken away.
 */
async function lockLook(tx: Tx, member: Member): Promise<typeof companyLook.$inferSelect> {
  const { companyId } = member
  await tx.insert(companyLook).values({ companyId }).onConflictDoNothing()
  const [row] = await tx.select().from(companyLook).where(eq(companyLook.companyId, companyId)).for('update')
  if (!row) throw new Error('The look of the company could not be read')
  await stillAllowed(tx, member, 'settings.manage')
  return row
}

/** Records what everyone sees from now on, last, and reads the right again: the activity log may have made it wait. */
async function recordChange(
  tx: Tx,
  { audit }: Deps,
  member: Member,
  action: 'look.published' | 'look.reset',
  version: number,
): Promise<void> {
  const { companyId, userId: actorId } = member
  await audit.recordEvent(tx, { companyId, actorId, action, data: { version } })
  await stillAllowed(tx, member, 'settings.manage')
}

/** Shows the draft to everyone. Returns the number of what is now published. */
export async function publishLook(deps: Deps, member: Member): Promise<number> {
  const { companyId, userId } = member
  return await withCompany(deps.db, companyId, async (tx) => {
    const row = await lockLook(tx, member)
    const published = row.draft === null ? DEFAULT_LOOK : storedLook(row.draft)
    const version = row.version + 1
    await tx
      .update(companyLook)
      .set({ draft: published, published, publishedAt: new Date(), publishedBy: userId, version })
      .where(eq(companyLook.companyId, companyId))
    await giveUpUnusedAssets(tx, { companyId, draft: published, published }, MOST_UNUSED)
    await recordChange(tx, deps, member, 'look.published', version)
    return version
  })
}

/**
 * Returns to the look of Reimbear, and forgets the draft too. The number goes up here as well: a look that is published
 * later must not get the number of one that is still held in memory.
 */
export async function resetLook(deps: Deps, member: Member): Promise<void> {
  const { companyId } = member
  await withCompany(deps.db, companyId, async (tx) => {
    const version = (await lockLook(tx, member)).version + 1
    await tx
      .update(companyLook)
      .set({ draft: null, published: null, publishedAt: null, publishedBy: null, version })
      .where(eq(companyLook.companyId, companyId))
    await giveUpUnusedAssets(tx, { companyId, draft: null, published: null }, MOST_UNUSED)
    await recordChange(tx, deps, member, 'look.reset', version)
  })
}

/** Keeps an image for the draft to name. It is opened away from the server, and written again as a PNG. */
export async function addAsset(
  deps: Deps,
  member: Member,
  kind: AssetKind,
  file: Buffer,
): Promise<{ id: string; width: number; height: number }> {
  const { companyId } = member
  await countOne(deps, IMAGES, companyId)
  const mediaType = sniffType(file)
  if (mediaType === null || mediaType === 'heic' || mediaType === 'application/pdf') {
    throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE')
  }
  const rendered = await deps.renderer.render({ kind: 'image', mediaType, ...ASSET_BOXES[kind] }, file)
  if (!rendered.ok && rendered.reason === 'away') {
    deps.log.error({ company: companyId }, 'The preview service gave no answer. An image could not be opened')
    throw new ApiError(503, 'PREVIEW_UNAVAILABLE')
  }
  const image = rendered.ok ? rendered.pages[0] : undefined
  if (image === undefined) throw new ApiError(422, 'IMAGE_REFUSED')

  const { bytes, width, height } = image
  const key = await withCompany(deps.db, companyId, async (tx) => {
    await requireRoom(tx, deps, companyId, bytes.length)
    return await companyKey(tx, deps.config.secretKey, companyId)
  })
  const objectKey = newObjectKey(companyId)
  await store(deps, objectKey, sealBytes(key, bytes, objectKey))
  try {
    return await withCompany(deps.db, companyId, async (tx) => {
      // The new one is in no look yet.
      await giveUpUnusedAssets(tx, await lockLook(tx, member), MOST_UNUSED - 1, { olderThanADay: true })
      await takeRoom(tx, deps, companyId, bytes.length)
      const sha256 = createHash('sha256').update(bytes).digest()
      const [asset] = await tx
        .insert(lookAsset)
        .values({ companyId, kind, objectKey, width, height, sha256, byteSize: bytes.length })
        .returning({ id: lookAsset.id })
      if (!asset) throw new Error('The image was not recorded')
      return { id: asset.id, width, height }
    })
  } catch (error) {
    await deps.files.remove(objectKey)
    throw error
  }
}

async function store({ files }: Deps, objectKey: string, sealed: Buffer): Promise<void> {
  try {
    await files.put(objectKey, Readable.from([sealed]))
  } catch (error) {
    throw error instanceof StorageFull ? new ApiError(507, 'STORAGE_FULL') : error
  }
}

/**
 * Gives up the images that neither the draft nor the published look names, but for the `most` that were sent last: a
 * draft that is being edited may still name them. With `olderThanADay`, those go too that were sent before that. The
 * files go a week later, so that no backup of the database is ahead of its files.
 */
async function giveUpUnusedAssets(
  tx: Tx,
  { companyId, draft, published }: Pick<typeof companyLook.$inferSelect, 'companyId' | 'draft' | 'published'>,
  most: number,
  { olderThanADay = false } = {},
): Promise<void> {
  const used = [draft, published].filter((stored) => stored !== null).flatMap((stored) => idsOf(storedLook(stored)))
  const { id, objectKey, byteSize, createdAt } = lookAsset
  const unused = await tx
    .select({ id, isOld: sql<boolean>`${createdAt} < now() - interval '1 day'` })
    .from(lookAsset)
    .where(and(eq(lookAsset.companyId, companyId), used.length > 0 ? notInArray(id, used) : undefined))
    .orderBy(desc(createdAt), desc(id))
  const leaving = unused.filter(({ isOld }, index) => index >= most || (olderThanADay && isOld)).map((row) => row.id)
  if (leaving.length === 0) return
  const gone = await tx
    .delete(lookAsset)
    .where(and(eq(lookAsset.companyId, companyId), inArray(id, leaving)))
    .returning({ objectKey, byteSize })
  const removeAfter = sql`now() + interval '7 days'`
  await tx
    .insert(fileRemoval)
    .values(gone.map((file) => ({ companyId, ...file, reason: 'replaced' as const, removeAfter })))
}

/**
 * The company whose look is asked for: the one that is named, or else the only one of the installation. Null when there
 * are several, or none.
 */
export async function lookCompany({ authDb }: Deps, named: string | undefined): Promise<string | null> {
  if (named !== undefined) return canonicalUuid(named, 'The company id')
  const [only, ...others] = await authDb.select({ id: authCompany.id }).from(authCompany).limit(2)
  return only !== undefined && others.length === 0 ? only.id : null
}

/** What everyone may see of a company: nothing of its draft. Null for a company without a look, or that is none. */
export async function readPublished(
  { db }: Deps,
  companyId: string,
): Promise<{ look: FullLook; version: number } | null> {
  const row = await withCompany(db, companyId, (tx) => lookRow(tx, companyId))
  return row?.published == null ? null : { look: storedLook(row.published), version: row.version }
}

/** An image of the published look, as a PNG. Null for any other. */
export async function publishedAsset(deps: Deps, companyId: string, id: string): Promise<Buffer | null> {
  const published = await readPublished(deps, companyId)
  const assetId = canonicalUuid(id, 'The image id')
  if (published === null || !idsOf(published.look).includes(assetId)) return null
  return (await openAssets(deps, companyId, [assetId])).get(assetId) ?? null
}

/** An image that the draft names, or that was sent for it, as a PNG. Null for one that the company does not have. */
export async function draftAsset(deps: Deps, companyId: string, id: string): Promise<Buffer | null> {
  const assetId = canonicalUuid(id, 'The image id')
  return (await openAssets(deps, companyId, [assetId])).get(assetId) ?? null
}

/** Opens images of a company, by their ids. One whose file is gone is left out, as if the look did not have it. */
async function openAssets(deps: Deps, companyId: string, ids: string[]): Promise<Map<string, Buffer>> {
  const images = new Map<string, Buffer>()
  if (ids.length === 0) return images
  const { key, rows } = await withCompany(deps.db, companyId, async (tx) => ({
    key: await companyKey(tx, deps.config.secretKey, companyId),
    rows: await tx
      .select({ id: lookAsset.id, objectKey: lookAsset.objectKey })
      .from(lookAsset)
      .where(and(eq(lookAsset.companyId, companyId), inArray(lookAsset.id, ids))),
  }))
  for (const { id, objectKey } of rows) {
    try {
      images.set(id, openBytes(key, await buffer(await deps.files.get(objectKey)), objectKey))
    } catch (error) {
      if (!(error instanceof FileMissing)) throw error
      deps.log.error({ company: companyId, image: id }, 'The file of an image of the look is missing')
    }
  }
  return images
}

/** What an email or a PDF shows of a company. */
export type PublishedLook = {
  name: string
  theme: Theme
  /** As PNG. A company that has one logo only has it for both modes. */
  logo: { light: Buffer; dark: Buffer } | null
  footer: string | null
  showBear: boolean
  version: number
}

const KEPT_MS = 60_000

/** What each server holds, by company and version. */
const kept = new WeakMap<Deps, Map<string, { until: number; look: Promise<PublishedLook> }>>()

/**
 * The published look of a company, or null when it has none and gets that of Reimbear. The version is read each time, so
 * a change shows at once. The theme and the opened logo of a version are held for a minute.
 */
export async function publishedLook(deps: Deps, companyId: string): Promise<PublishedLook | null> {
  const company = canonicalUuid(companyId, 'The company id')
  const published = await readPublished(deps, company)
  if (published === null) return null

  const looks = kept.get(deps) ?? new Map<string, { until: number; look: Promise<PublishedLook> }>()
  kept.set(deps, looks)
  const now = Date.now()
  for (const [name, { until }] of looks) if (until <= now) looks.delete(name)

  const name = `${company}:${published.version}`
  const held = looks.get(name)
  if (held) return await held.look
  const look = openLook(deps, company, published)
  looks.set(name, { until: now + KEPT_MS, look })
  try {
    return await look
  } catch (error) {
    looks.delete(name)
    throw error
  }
}

async function openLook(
  deps: Deps,
  companyId: string,
  { look, version }: { look: FullLook; version: number },
): Promise<PublishedLook> {
  const { theme } = companyTheme(look)
  const { 'logo-light': light, 'logo-dark': dark } = look.assets
  const images = await openAssets(
    deps,
    companyId,
    [light, dark].filter((id) => id !== null),
  )
  const [forLight, forDark] = [images.get(light ?? dark ?? ''), images.get(dark ?? light ?? '')]
  return {
    name: theme.name,
    theme,
    logo: forLight && forDark ? { light: forLight, dark: forDark } : null,
    footer: look.footer,
    showBear: look.showBear,
    version,
  }
}
