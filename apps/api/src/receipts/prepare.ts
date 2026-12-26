import { Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { RateLimitRule } from '../auth/rate-limit.ts'
import { companyKey } from '../crypto/secrets.ts'
import { fileRemoval, type ReceiptRow, receipt, receiptPage } from '../db/expense-schema.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { sealBytes } from '../files/cipher.ts'
import { newObjectKey } from '../files/store.ts'
import type { Job } from '../jobs/outbox.ts'
import type { Attempt } from '../jobs/queue.ts'
import type { Rendered } from '../preview/render.ts'
import { afterPrepared } from '../reading/start.ts'
import { openStored } from './access.ts'

/** Files that fail take the time of everyone, so after these the others of the same person wait for the next day. */
const FAILED_PREVIEWS: RateLimitRule = { name: 'receipt:failed-preview', max: 5, windowSeconds: 86_400 }

/** Why a receipt has no preview. */
export type PreviewError = Exclude<Extract<Rendered, { ok: false }>['reason'], 'away'> | 'too-many-failures'

/**
 * Draws the pages of a receipt and keeps them, for being seen and read. It does nothing for one that is deleted or was
 * prepared before. When it throws, the job is tried again.
 */
export async function prepareReceipt(
  deps: Deps,
  { companyId, receiptId }: Extract<Job, { kind: 'receipt.prepare' }>,
  attempt: Attempt,
): Promise<void> {
  const found = await withCompany(deps.db, companyId, async (tx) => {
    const [row] = await tx.select().from(receipt).where(isPending(companyId, receiptId))
    return row && { row, key: await companyKey(tx, deps.config.secretKey, companyId) }
  })
  if (!found) return
  const { row, key } = found

  // Counted before the file is opened and given back after: a file that takes this process down with it counts too.
  const person = `${companyId}|${row.ownerId}`
  const { allowed, window } = await deps.limiter.hit(FAILED_PREVIEWS, person)
  if (!allowed) return await endPreview(deps, row, 'too-many-failures')
  const isNoFailure = () => deps.limiter.refund(FAILED_PREVIEWS, person, window)

  let rendered: Rendered
  try {
    const file = await buffer(await openStored(deps, key, row.objectKey))
    rendered = await deps.renderer.render({ kind: 'receipt', mediaType: row.mediaType }, file, attempt.signal)
    if (rendered.ok) await keepPages(deps, row, key, rendered)
    // The service may have been away, or stopped in the middle.
    else if (isBroken(rendered.reason) && !attempt.last) throw new Error('The preview service gave no answer')
  } catch (error) {
    // Nobody would write it after the last attempt.
    if (attempt.last) await endPreview(deps, row, 'crashed')
    await isNoFailure()
    throw error
  }
  if (rendered.ok) await isNoFailure()
  // In the end, a file that nobody could open is told from one that broke whoever opened it by nothing.
  else await endPreview(deps, row, isBroken(rendered.reason) ? 'crashed' : rendered.reason)
}

function isBroken(reason: Extract<Rendered, { ok: false }>['reason']): reason is 'crashed' | 'away' {
  return reason === 'crashed' || reason === 'away'
}

/** Writes that a receipt has no preview, unless it got one or was deleted meanwhile. */
export async function endPreview(
  deps: Deps,
  { companyId, id }: Pick<ReceiptRow, 'companyId' | 'id'>,
  reason: PreviewError,
): Promise<void> {
  await withCompany(deps.db, companyId, async (tx) => {
    await tx.update(receipt).set({ previewState: 'failed', previewError: reason }).where(isPending(companyId, id))
  })
}

function isPending(companyId: string, id: string) {
  return and(eq(receipt.companyId, companyId), eq(receipt.id, id), eq(receipt.previewState, 'pending'))
}

/**
 * Stores the pages, then writes their rows. Until then the files are written down as due for removal: a crash would
 * otherwise leave up to twenty files without an owner, and the clean-up stops at that many.
 */
async function keepPages(
  deps: Deps,
  { companyId, id }: ReceiptRow,
  key: Buffer,
  { pages, pageCount }: Extract<Rendered, { ok: true }>,
): Promise<void> {
  const drawn = pages.map((page) => ({ ...page, objectKey: newObjectKey(companyId) }))
  const keys = drawn.map(({ objectKey }) => objectKey)
  await withCompany(deps.db, companyId, async (tx) => {
    const removeAfter = sql`now() + interval '1 day'`
    await tx.insert(fileRemoval).values(
      drawn.map(({ objectKey, bytes }) => {
        return { companyId, objectKey, byteSize: bytes.length, reason: 'orphan' as const, removeAfter }
      }),
    )
  })
  for (const { objectKey, bytes } of drawn) {
    await deps.files.put(objectKey, Readable.from([sealBytes(key, bytes, objectKey)]))
  }

  await withCompany(deps.db, companyId, async (tx) => {
    // The lock makes two runs of the job, and the deletion of the receipt, wait for each other.
    const [ready] = await tx
      .update(receipt)
      .set({ previewState: 'ready', previewError: null, pageCount })
      .where(isPending(companyId, id))
      .returning()
    if (!ready) return
    const kept = await tx
      .delete(fileRemoval)
      .where(and(eq(fileRemoval.companyId, companyId), inArray(fileRemoval.objectKey, keys)))
      .returning({ id: fileRemoval.id })
    // This took so long that the clean-up removed some of the files. The next attempt stores them again.
    if (kept.length < keys.length) throw new Error('Pages were removed before their rows were written')
    await tx.insert(receiptPage).values(
      drawn.map(({ objectKey, bytes, width, height }, index) => {
        return { companyId, receiptId: id, page: index + 1, objectKey, width, height, byteSize: bytes.length }
      }),
    )
    await afterPrepared(tx, deps, ready)
  })
  deps.outbox.dispatchSoon()
}
