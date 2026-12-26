import { createHash } from 'node:crypto'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { and, asc, eq, isNull, ne, notExists, sql } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import type { RateLimitRule } from '../auth/rate-limit.ts'
import { stillAllowed } from '../auth/still-allowed.ts'
import { type Created, createOnce } from '../business/ids.ts'
import { companyKey } from '../crypto/secrets.ts'
import type { Tx } from '../db/client.ts'
import { expense, fileRemoval, receipt, receiptPage } from '../db/expense-schema.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { errorCode } from '../error-code.ts'
import { ApiError } from '../errors.ts'
import { encryptStream } from '../files/cipher.ts'
import { type FileStore, newObjectKey, StorageFull } from '../files/store.ts'
import { type AcceptedType, sniffType } from '../preview/render.ts'
import { fileNameOf } from './file-name.ts'

export const MAX_UPLOAD_BYTES = 20_000_000

/** What a refused upload may still send before the connection is closed on it. No honest one is longer: see below. */
const MAX_SKIPPED_BYTES = 25_000_000

/**
 * How long an upload may take: between two pieces, in all, and once it is refused. A sender who gives one byte now and
 * then is never silent, and would otherwise hold a connection and a file for as long as they like. In all it stays far
 * below the age at which the clean-up takes a file for one that nobody owns.
 */
const UPLOAD_TIMES = { silenceMs: 30_000, totalMs: 5 * 60_000, refusedMs: 30_000 }

/** The uploads that one person may have open at once, those included that are refused and still being read. */
export const MAX_OPEN_UPLOADS = 10

/** How long the person who has them all open is told to wait, in seconds. */
export const OPEN_UPLOADS_WAIT = 5

/** What tells the type of a file. */
const HEAD_BYTES = 12

const UPLOADS: RateLimitRule = { name: 'receipt:upload', max: 300, windowSeconds: 86_400 }
const MAX_LOOSE_RECEIPTS = 200

/** The body of a request, read piece by piece. */
export type Upload = {
  /** The next bytes, or null at the end. Refuses an upload that was cut, that is silent, or that takes too long. */
  next(): Promise<Buffer | null>
  /**
   * Takes what is still to come and keeps none of it. A browser that is answered while it is sending may never show the
   * answer. Returns false when the end did not come in time: the connection is then of no more use.
   */
  skipRest(): Promise<boolean>
}

/** Reads a body. Destroying the stream would close the connection before the answer, so nothing here does it. */
export function uploadOf(body: Readable, times: Partial<typeof UPLOAD_TIMES> = {}): Upload {
  const { silenceMs, totalMs, refusedMs } = { ...UPLOAD_TIMES, ...times }
  let deadline = performance.now() + totalMs
  // A connection may break when nobody reads, and an error that nobody listens to ends the process.
  body.on('error', () => {})
  const chunks: AsyncIterator<Buffer> = body.iterator({ destroyOnReturn: false })
  let taken = 0
  let state: 'open' | 'ended' | 'broken' = 'open'

  async function next(): Promise<Buffer | null> {
    let timer: NodeJS.Timeout | undefined
    try {
      const left = deadline - performance.now()
      // Bytes that are there already would win against a timer that has run out.
      if (left <= 0) throw new Error('The upload took too long')
      const tooLate = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Nothing came in time')), Math.min(silenceMs, left))
      })
      const chunk = await Promise.race([chunks.next(), tooLate])
      if (chunk.done) {
        state = 'ended'
        return null
      }
      taken += chunk.value.length
      return chunk.value
    } catch {
      state = 'broken'
      throw new ApiError(400, 'INVALID_REQUEST')
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    next,
    async skipRest() {
      deadline = Math.min(deadline, performance.now() + refusedMs)
      try {
        while (state === 'open' && taken <= MAX_SKIPPED_BYTES) await next()
      } catch {
        // It broke, which the state says.
      }
      return state === 'ended'
    },
  }
}

/**
 * Counts the uploads that each person has open on this server. `enter` returns what to call once when the upload has
 * ended, or null for one too many.
 */
export function openUploads(): { enter(userId: string): (() => void) | null } {
  const open = new Map<string, number>()
  return {
    enter(userId) {
      const count = open.get(userId) ?? 0
      if (count >= MAX_OPEN_UPLOADS) return null
      open.set(userId, count + 1)
      return () => {
        const others = (open.get(userId) ?? 1) - 1
        if (others > 0) open.set(userId, others)
        else open.delete(userId)
      }
    },
  }
}

type StoredFile = { objectKey: string; mediaType: AcceptedType; size: number; sha256: Buffer }

/**
 * Stores the file that an upload brings, encrypted with the key of the company as it passes: it is never whole in
 * memory. A file that is refused leaves nothing in the store.
 */
export async function storeUpload(
  files: FileStore,
  upload: Upload,
  { companyId, key }: { companyId: string; key: Buffer },
): Promise<StoredFile> {
  const objectKey = newObjectKey(companyId)
  const hash = createHash('sha256')
  let size = 0
  let mediaType: AcceptedType | undefined

  async function* checked(): AsyncGenerator<Buffer> {
    let head = Buffer.alloc(0)
    for (let chunk = await upload.next(); chunk !== null; chunk = await upload.next()) {
      size += chunk.length
      if (size > MAX_UPLOAD_BYTES) throw new ApiError(413, 'BODY_TOO_LARGE')
      hash.update(chunk)
      if (mediaType !== undefined) {
        yield chunk
        continue
      }
      head = Buffer.concat([head, chunk])
      if (head.length < HEAD_BYTES) continue
      mediaType = acceptedType(head)
      yield head
    }
    if (size === 0) throw new ApiError(422, 'FILE_EMPTY')
    if (mediaType !== undefined) return
    mediaType = acceptedType(head)
    yield head
  }

  const encrypted = encryptStream(key, objectKey)
  const passed = pipeline(checked, encrypted)
  // A failure destroys the encrypted stream with its error, which the store then throws.
  passed.catch(() => {})
  await files.put(objectKey, encrypted)
  await passed
  if (mediaType === undefined) throw new Error('A file was stored without its type')
  return { objectKey, mediaType, size, sha256: hash.digest() }
}

function acceptedType(head: Buffer): AcceptedType {
  const type = sniffType(head)
  if (type === 'heic') throw new ApiError(415, 'HEIC_NOT_SUPPORTED')
  if (type === null) throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE')
  return type
}

/**
 * Takes a receipt that a member sends. The file is stored first and its row is written second: a crash in between leaves
 * a file that nobody owns, which the clean-up finds, and never a row without its file.
 */
export async function receiveReceipt(
  deps: Deps,
  member: Member,
  sent: { id: string; name: string; upload: Upload },
): Promise<{ created: Created; sameFileAs: string | null }> {
  const { companyId, userId } = member
  const { allowed, retryAfter } = await deps.limiter.hit(UPLOADS, `${companyId}|${userId}`)
  if (!allowed) throw new ApiError(429, 'RATE_LIMITED', { retryAfter })

  const key = await withCompany(deps.db, companyId, async (tx) => {
    const [known] = await tx
      .select({ id: receipt.id })
      .from(receipt)
      .where(and(eq(receipt.companyId, companyId), eq(receipt.id, sent.id), eq(receipt.ownerId, userId)))
    // One that is sent again takes no more room.
    if (!known) await requireRoom(tx, deps, member, 1)
    return await companyKey(tx, deps.config.secretKey, companyId)
  })

  const file = await storeUpload(deps.files, sent.upload, { companyId, key }).catch((error: unknown) => {
    if (!(error instanceof StorageFull)) throw error
    deps.log.error({ code: 'ENOSPC' }, 'There is no room left to store files. Receipts are refused')
    throw new ApiError(507, 'STORAGE_FULL')
  })

  try {
    const result = await withCompany(deps.db, companyId, async (tx) => {
      // They may have left the company or lost the right while their file was coming.
      await stillAllowed(tx, member, 'expense.create')
      return {
        sameFileAs: await sameFile(tx, member, sent.id, file.sha256),
        created: await createOnce(
          tx,
          { table: receipt, id: sent.id, ownerId: userId, bodySha256: file.sha256 },
          async (tx) => await addReceipt(tx, deps, member, { id: sent.id, name: sent.name, file }),
        ),
      }
    })
    if (result.created === 'created') deps.outbox.dispatchSoon()
    else await discard(deps, file.objectKey)
    return result
  } catch (error) {
    // After any other failure the row may have been written all the same, as when the connection is lost at the end.
    if (error instanceof ApiError) await discard(deps, file.objectKey)
    throw error
  }
}

async function addReceipt(
  tx: Tx,
  deps: Deps,
  member: Member,
  { id, name, file }: { id: string; name: string; file: StoredFile },
): Promise<void> {
  const { companyId, userId } = member
  const { objectKey, mediaType, size, sha256 } = file
  // Two files at the same moment would both find the last place free. Two companies may share a number and then wait.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`reimbear.storage:${companyId}`}, 0))`)
  await requireRoom(tx, deps, member, size)
  // The clean-up took the file for one that nobody owns, which no upload lasts long enough for unless a clock jumped. It
  // may be gone by now, so the receipt is refused and sent again under another key.
  const isDue = and(eq(fileRemoval.companyId, companyId), eq(fileRemoval.objectKey, objectKey))
  if ((await tx.$count(fileRemoval, isDue)) > 0) throw new ApiError(400, 'INVALID_REQUEST')
  const waiting = await tx.$count(
    receipt,
    and(eq(receipt.companyId, companyId), eq(receipt.ownerId, userId), eq(receipt.previewState, 'pending')),
  )
  await tx.insert(receipt).values({
    ...{ id, companyId, ownerId: userId, originalName: fileNameOf(name, mediaType) },
    ...{ mediaType, byteSize: size, sha256, objectKey },
  })
  // Whoever sends many files at once waits behind everyone else.
  await deps.outbox.queueJob(tx, { kind: 'receipt.prepare', companyId, receiptId: id }, { priority: -waiting })
  await deps.audit.recordEvent(tx, {
    companyId,
    actorId: userId,
    action: 'receipt.received',
    targetId: id,
    data: { size, sha256: sha256.toString('hex') },
  })
}

/** Refuses a receipt when the person has too many that are used nowhere, or when the company has no room for it. */
async function requireRoom(tx: Tx, deps: Deps, { companyId, userId }: Member, size: number): Promise<void> {
  const used = tx
    .select({ one: sql`1` })
    .from(expense)
    .where(and(eq(expense.companyId, companyId), eq(expense.receiptId, receipt.id)))
  // One that was submitted cannot be deleted, so it is not counted against the person.
  const loose = await tx.$count(
    receipt,
    and(eq(receipt.companyId, companyId), eq(receipt.ownerId, userId), isNull(receipt.lockedAt), notExists(used)),
  )
  if (loose >= MAX_LOOSE_RECEIPTS) throw new ApiError(409, 'TOO_MANY_LOOSE_RECEIPTS')

  let stored = size
  // What was deleted stays on the disk for some days. Without it, whoever sends and deletes in turn has no limit.
  for (const table of [receipt, receiptPage, fileRemoval]) {
    const [sum] = await tx
      .select({ bytes: sql<number>`coalesce(sum(${table.byteSize}), 0)`.mapWith(Number) })
      .from(table)
      .where(eq(table.companyId, companyId))
    stored += sum?.bytes ?? 0
  }
  if (stored > deps.config.storagePerCompany) throw new ApiError(507, 'COMPANY_STORAGE_FULL')
}

/** The first other receipt of this person that is the same file. One of someone else is not told. */
async function sameFile(tx: Tx, member: Member, id: string, sha256: Buffer): Promise<string | null> {
  const [same] = await tx
    .select({ id: receipt.id })
    .from(receipt)
    .where(
      and(
        eq(receipt.companyId, member.companyId),
        eq(receipt.sha256, sha256),
        eq(receipt.ownerId, member.userId),
        ne(receipt.id, id),
      ),
    )
    .orderBy(asc(receipt.receivedAt), asc(receipt.id))
    .limit(1)
  return same?.id ?? null
}

/** Removes a file that no row will name. The clean-up finds it if this fails. */
async function discard(deps: Deps, objectKey: string): Promise<void> {
  await deps.files.remove(objectKey).catch((error: unknown) => {
    deps.log.error({ code: errorCode(error) }, 'A file that was refused could not be removed')
  })
}
