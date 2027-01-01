import { buffer } from 'node:stream/consumers'
import { latestDay, todayIn } from '@reimbear/core'
import {
  type FailureReason,
  type KeptReading,
  type ReadResult,
  type ReceiptImage,
  reviewReading,
  type Usage,
} from '@reimbear/reading'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { companyKey } from '../crypto/secrets.ts'
import { type ReadingRow, reading, readingUse } from '../db/accounting-schema.ts'
import type { Tx } from '../db/client.ts'
import { memberView, receipt } from '../db/expense-schema.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import type { Job } from '../jobs/outbox.ts'
import type { Attempt } from '../jobs/queue.ts'
import { openStored, type ReceiptPageRow, receiptPages } from '../receipts/access.ts'
import { categoryOfKind } from '../settings/service.ts'
import { companyOf } from '../settings/starter.ts'
import { reachedPart, tellBudget, tokensThisMonth } from './budget.ts'
import { withYear } from './date.ts'
import { withFacts } from './facts.ts'
import { limitsOf, lockReadingSettings, readingKeyOf, readingSettingsOf, stateOf, stopReading } from './service.ts'
import { MOST_PAGES } from './start.ts'

/** Why a receipt was not read. Those of the provider, and ours. */
type Reason =
  | FailureReason
  /** The company has no key any more. */
  | 'no-key'
  /** Its worker died or was told to end. Nobody knows what the provider billed. */
  | 'interrupted'
  /** The request before got no answer, and the budget has no room for another. */
  | 'company-budget'
  /** The pictures of its pages cannot be opened. */
  | 'pages-missing'

const TRIED_AGAIN: ReadonlySet<Reason> = new Set<Reason>(['busy', 'provider-down'])
const NOTHING_USED: Usage = { inputTokens: 0, outputTokens: 0 }

type Begun = {
  row: ReadingRow
  /** The latest day that had begun somewhere when the receipt arrived: a day without a year is none after it. */
  receivedOn: string
  /** The latest day that its expense may have: a later one is a doubt. */
  today: string
  pages: ReceiptPageRow[]
  /** What the files of the company open with. */
  fileKey: Buffer
  apiKey: string
  /** The key as it is stored, or null for the one of the installation. */
  usedKey: string | null
}

/**
 * Reads a receipt with the provider and keeps what was read. It does nothing for one that was deleted or that is read
 * already, and nothing twice: a reading whose worker died after it began is given up, because it may have been billed.
 * When it throws, the job is tried again.
 */
export async function runReading(
  deps: Deps,
  { companyId, readingId }: Extract<Job, { kind: 'reading.run' }>,
  attempt: Attempt,
): Promise<void> {
  const begun = await withCompany(deps.db, companyId, (tx) => begin(tx, deps, { companyId, readingId }, attempt))
  if (!begun) return
  const { row, pages, fileKey, apiKey, today } = begun

  let images: ReceiptImage[]
  try {
    images = await imagesOf(deps, fileKey, pages)
  } catch (error) {
    if (attempt.last) await fail(deps, begun, 'pages-missing', NOTHING_USED)
    else await wait(deps, row, null, NOTHING_USED)
    throw error
  }

  let result: ReadResult
  try {
    result = await deps.readerFor({ apiKey }).read(images, { today, signal: attempt.signal })
  } catch (error) {
    await fail(deps, begun, 'interrupted', null)
    throw notRead(error)
  }
  if (result.ok) await keep(deps, begun, result)
  else {
    const { reason, usage = NOTHING_USED } = result
    if (attempt.last || !TRIED_AGAIN.has(reason)) await fail(deps, begun, reason, usage)
    else if (await wait(deps, row, reason, usage)) {
      throw notRead(Object.assign(new Error(reason), { code: reason.replace('-', '_').toUpperCase() }))
    }
  }
  deps.outbox.dispatchSoon()
}

/** What the queue and the log are told. Neither repeats more of the cause than its code. */
function notRead(cause: unknown): Error {
  return new Error('The receipt could not be read', { cause })
}

/** Marks a reading as running and gathers what it needs, unless there is nothing to do. */
async function begin(
  tx: Tx,
  deps: Deps,
  { companyId, readingId }: { companyId: string; readingId: string },
  attempt: Attempt,
): Promise<Begun | null> {
  const isThis = and(eq(reading.companyId, companyId), eq(reading.id, readingId))
  const [row] = await tx.select().from(reading).where(isThis).for('update')
  if (!row || row.state === 'done' || row.state === 'failed') return null
  if (row.state === 'running') {
    // Delivered twice, the same attempt is still at work. A later one means that its worker is gone.
    if (attempt.number > row.attempts) await end(tx, row, { reason: 'interrupted', usage: null })
    return null
  }

  const settings = await readingSettingsOf(tx, companyId)
  const fileKey = await companyKey(tx, deps.config.secretKey, companyId)
  const apiKey = readingKeyOf(deps, fileKey, settings)
  if (apiKey === null) {
    await end(tx, row, { reason: whyStopped(deps, settings), usage: NOTHING_USED })
    return null
  }
  await tx.update(reading).set({ state: 'running', reason: null, attempts: attempt.number }).where(isThis)
  const [read] = await tx
    .select({ receivedAt: receipt.receivedAt })
    .from(receipt)
    .where(and(eq(receipt.companyId, companyId), eq(receipt.id, row.receiptId)))
  if (!read) throw new Error('The receipt of a reading was not found')
  return {
    row,
    receivedOn: latestDay(read.receivedAt),
    today: latestDay(new Date()),
    pages: (await receiptPages(tx, row.receiptId)).slice(0, MOST_PAGES),
    fileKey,
    apiKey,
    usedKey: deps.config.readingApiKey === null ? (settings?.keyEncrypted ?? null) : null,
  }
}

/** The provider refused the key for another receipt, or an administrator removed it. */
function whyStopped(deps: Deps, settings: Parameters<typeof stateOf>[1]): Reason {
  const state = stateOf(deps, settings)
  if (state === 'refused') return 'key-refused'
  return state === 'no-credit' ? 'no-credit' : 'no-key'
}

async function imagesOf(deps: Deps, key: Buffer, pages: readonly ReceiptPageRow[]): Promise<ReceiptImage[]> {
  const images: ReceiptImage[] = []
  for (const { objectKey } of pages) {
    images.push({ bytes: await buffer(await openStored(deps, key, objectKey)), mediaType: 'image/webp' })
  }
  return images
}

/**
 * Leaves the reading to the next attempt, with the reason that it waits for. The next request takes over what this one
 * reserved. With a `usage` of null this one may have been billed: its reservation stays in the budget, and the next one
 * needs as much again. Returns false when there is no next attempt: the budget has no room for it, or the receipt was
 * deleted.
 */
async function wait(deps: Deps, row: ReadingRow, reason: Reason | null, usage: Usage | null): Promise<boolean> {
  const { companyId, id } = row
  return withCompany(deps.db, companyId, async (tx) => {
    const { monthlyTokenLimit: limit } = limitsOf(deps, await lockReadingSettings(tx, companyId))
    const company = await companyOf(tx, companyId)
    let hasRoom = true
    if (usage === null) {
      const { unansweredTokens, reservedTokens } = readingUse
      await tx
        .update(readingUse)
        .set({ unansweredTokens: sql`${unansweredTokens} + ${reservedTokens}` })
        .where(and(eq(readingUse.companyId, companyId), eq(readingUse.readingId, id)))
      hasRoom = (await tokensThisMonth(tx, company)) <= limit
    }
    if (hasRoom) {
      const waiting = await tx.update(reading).set({ state: 'waiting', reason }).where(isRunning(row)).returning()
      if (waiting.length > 0) return true
    }
    await end(tx, row, { reason: 'company-budget', usage: NOTHING_USED })
    if (!hasRoom) await tellBudget(tx, deps, company, limit, 100)
    return false
  })
}

async function keep(deps: Deps, begun: Begun, result: Extract<ReadResult, { ok: true }>): Promise<void> {
  const { row, receivedOn, today } = begun
  const { companyId } = row
  const read = reviewReading(withYear(result.fields, receivedOn), { today })
  await withCompany(deps.db, companyId, async (tx) => {
    const settings = await lockReadingSettings(tx, companyId)
    const kind = read.kind.value
    const category = kind === null ? null : await categoryOfKind(tx, companyId, kind)
    const { timeZone } = await companyOf(tx, companyId)
    const fields: KeptReading = {
      ...withFacts(read, {
        categoryKind: category?.kind ?? null,
        language: await languageOf(tx, row),
        today: todayIn(timeZone, new Date()),
      }),
      categoryId: category?.id ?? null,
    }
    await end(tx, row, { fields, usage: result.usage })
    await tellIfMostIsUsed(tx, deps, companyId, limitsOf(deps, settings).monthlyTokenLimit)
  })
}

/** The language of whoever sent the receipt, in which the form names the cities. */
async function languageOf(tx: Tx, { companyId, receiptId }: ReadingRow) {
  const [owner] = await tx
    .select({ locale: memberView.locale })
    .from(receipt)
    .innerJoin(memberView, and(eq(memberView.companyId, receipt.companyId), eq(memberView.userId, receipt.ownerId)))
    .where(and(eq(receipt.companyId, companyId), eq(receipt.id, receiptId)))
  // Somebody who left, or a receipt that was deleted meanwhile: nobody will read the name.
  return owner?.locale ?? 'en'
}

/** Ends a reading without fields. A `usage` of null leaves what it reserved in the budget. */
async function fail(deps: Deps, { row, usedKey }: Begun, reason: Reason, usage: Usage | null): Promise<void> {
  const { companyId } = row
  const isStop = reason === 'key-refused' || reason === 'no-credit'
  await withCompany(deps.db, companyId, async (tx) => {
    const settings = await lockReadingSettings(tx, companyId)
    await end(tx, row, { reason, usage })
    await tellIfMostIsUsed(tx, deps, companyId, limitsOf(deps, settings).monthlyTokenLimit)
    if (isStop && usedKey !== null) await stopReading(tx, deps, settings, { reason, usedKey, actorId: null })
  })
  // No company can do anything about it.
  if (isStop && usedKey === null) {
    deps.log.error({ reason }, 'The provider refuses the key of the installation. Receipts are not read')
  }
}

/**
 * Writes how a reading ended, and what it used. A receipt that was deleted meanwhile has no reading any more: the
 * answer is dropped, and what it cost stays in the budget.
 */
async function end(
  tx: Tx,
  row: ReadingRow,
  { reason = null, fields = null, usage }: { reason?: Reason | null; fields?: KeptReading | null; usage: Usage | null },
): Promise<void> {
  const { companyId, id } = row
  const state = fields === null ? 'failed' : 'done'
  await tx
    .update(reading)
    .set({ state, reason, fields, finishedAt: new Date() })
    .where(and(eq(reading.companyId, companyId), eq(reading.id, id), inArray(reading.state, ['waiting', 'running'])))
  if (usage === null) return
  await tx
    .update(readingUse)
    .set(usage)
    .where(and(eq(readingUse.companyId, companyId), eq(readingUse.readingId, id)))
}

function isRunning({ companyId, id }: ReadingRow) {
  return and(eq(reading.companyId, companyId), eq(reading.id, id), eq(reading.state, 'running'))
}

async function tellIfMostIsUsed(tx: Tx, deps: Deps, companyId: string, limit: number): Promise<void> {
  const company = await companyOf(tx, companyId)
  const part = reachedPart(await tokensThisMonth(tx, company), limit)
  if (part !== null) await tellBudget(tx, deps, company, limit, part)
}
