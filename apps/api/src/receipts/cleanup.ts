import { and, asc, eq, lte, sql } from 'drizzle-orm'
import type { RateLimitRule } from '../auth/rate-limit.ts'
import type { PeriodicTask } from '../background.ts'
import { authCompany } from '../db/auth-schema.ts'
import type { Tx } from '../db/client.ts'
import { fileRemoval, receipt } from '../db/expense-schema.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { errorCode } from '../error-code.ts'
import { KEY_OWNERS, ownedKeys } from '../files/owned-keys.ts'
import { orphansPassIsSuspended } from '../files/restored.ts'
import { endPreview } from './prepare.ts'

const HOUR_MS = 3_600_000

/** A file is stored before its row is written, and a slow upload is listed while it comes. */
const ORPHAN_AFTER_MS = 24 * HOUR_MS

/** A crash leaves a file or two. More than this comes from a restore or a mistake, and nothing may be deleted then. */
const MAX_ORPHANS = 20

/** The task is looked at every hour and done once a day, also when the server never runs for a whole day. */
const ONCE_A_DAY: RateLimitRule = { name: 'receipts:clean-up', max: 1, windowSeconds: 86_400 }

/** A month is longer than the few days that this takes. */
const PREPARED_AGAIN: RateLimitRule = { name: 'receipt:prepared-again', max: 3, windowSeconds: 30 * 86_400 }

/** The tables whose rows need their file. */
const KEEPERS = KEY_OWNERS.filter(({ leaving }) => !leaving).map(({ table }) => table)

/** Whether a row of the company needs this file. That it waits for its removal is no such need. */
async function isKept(tx: Tx, companyId: string, objectKey: string): Promise<boolean> {
  for (const table of KEEPERS) {
    if ((await tx.$count(table, and(eq(table.companyId, companyId), eq(table.objectKey, objectKey)))) > 0) return true
  }
  return false
}

/** What keeps the stored files and the receipts in step. */
export function cleanupTasks(deps: Deps): PeriodicTask[] {
  const run = async () => {
    const { allowed, window } = await deps.limiter.hit(ONCE_A_DAY, 'every company')
    if (!allowed) return
    try {
      await cleanUp(deps)
    } catch (error) {
      await deps.limiter.refund(ONCE_A_DAY, 'every company', window)
      throw error
    }
  }
  return [{ name: 'receipts:clean-up', everySeconds: 3_600, run }]
}

/** Goes through the companies one by one. What fails in one is logged, and holds up no other. */
export async function cleanUp(deps: Deps): Promise<void> {
  const steps = [removeDueFiles, putOrphansAside, resumePreviews]
  for (const { id } of await deps.authDb.select({ id: authCompany.id }).from(authCompany)) {
    for (const step of steps) {
      try {
        await step(deps, id)
      } catch (error) {
        deps.log.error({ company: id, code: errorCode(error) }, 'The files of a company could not be cleaned up')
      }
    }
  }
  deps.outbox.dispatchSoon()
}

/**
 * Removes the files whose time has come, except one that a row needs after all: only what says that it is due goes then.
 *
 * A file is removed inside the transaction that deletes its row. Whoever wants to keep the file deletes the same row, so
 * one of the two waits for the other, and a removal that stops in between is done again.
 */
async function removeDueFiles(deps: Deps, companyId: string): Promise<void> {
  const due = await withCompany(deps.db, companyId, (tx) =>
    tx
      .select({ id: fileRemoval.id })
      .from(fileRemoval)
      .where(and(eq(fileRemoval.companyId, companyId), lte(fileRemoval.removeAfter, sql`now()`))),
  )
  for (const { id } of due) {
    await withCompany(deps.db, companyId, async (tx) => {
      const [row] = await tx
        .delete(fileRemoval)
        .where(and(eq(fileRemoval.companyId, companyId), eq(fileRemoval.id, id)))
        .returning({ objectKey: fileRemoval.objectKey })
      if (row && !(await isKept(tx, companyId, row.objectKey))) await deps.files.remove(row.objectKey)
    })
  }
}

/**
 * Writes down the files that nobody owns, to be removed in seven days. After a restore, the rows of a file can be missing
 * although the file is somebody's: nothing is written down then, until an operator has looked.
 */
async function putOrphansAside(deps: Deps, companyId: string): Promise<void> {
  if (await orphansPassIsSuspended(deps.config.filesDir)) return
  const old: { objectKey: string; size: number }[] = []
  for await (const { objectKey, storedAt, size } of deps.files.list(companyId)) {
    if (storedAt.getTime() < Date.now() - ORPHAN_AFTER_MS) old.push({ objectKey, size })
  }
  if (old.length === 0) return
  await withCompany(deps.db, companyId, async (tx) => {
    const { needed, leaving } = await ownedKeys(tx, companyId)
    const orphans = old.filter(({ objectKey }) => !needed.has(objectKey) && !leaving.has(objectKey))
    if (orphans.length > MAX_ORPHANS) {
      const fields = { company: companyId, files: orphans.length }
      deps.log.error(fields, 'Too many files belong to nobody. None is removed: was a backup restored?')
      return
    }
    if (orphans.length === 0) return
    const removeAfter = sql`now() + interval '7 days'`
    await tx.insert(fileRemoval).values(
      orphans.map(({ objectKey, size }) => {
        return { companyId, objectKey, byteSize: size, reason: 'orphan' as const, removeAfter }
      }),
    )
  })
}

/**
 * Queues again the previews that never ended, because their worker died on its last attempt or the job was lost, and
 * those that were held back after too many failures. One that does not end after three times is given up.
 */
async function resumePreviews(deps: Deps, companyId: string): Promise<void> {
  // Behind what people send now, and behind one another, so that no company holds the queue.
  let queued = 0
  const queue = async (tx: Tx, receiptId: string) => {
    queued++
    await deps.outbox.queueJob(tx, { kind: 'receipt.prepare', companyId, receiptId }, { priority: -queued })
  }

  const lost = await withCompany(deps.db, companyId, (tx) =>
    tx
      .select({ companyId: receipt.companyId, id: receipt.id })
      .from(receipt)
      .where(
        and(
          eq(receipt.companyId, companyId),
          eq(receipt.previewState, 'pending'),
          lte(receipt.receivedAt, sql`now() - interval '1 hour'`),
        ),
      )
      .orderBy(asc(receipt.receivedAt)),
  )
  for (const row of lost) {
    const { allowed } = await deps.limiter.hit(PREPARED_AGAIN, `${companyId}|${row.id}`)
    if (allowed) await withCompany(deps.db, companyId, (tx) => queue(tx, row.id))
    else await endPreview(deps, row, 'crashed')
  }

  await withCompany(deps.db, companyId, async (tx) => {
    const heldBack = await tx
      .update(receipt)
      .set({ previewState: 'pending', previewError: null })
      .where(and(eq(receipt.companyId, companyId), eq(receipt.previewError, 'too-many-failures')))
      .returning({ id: receipt.id })
    for (const { id } of heldBack) await queue(tx, id)
  })
}
