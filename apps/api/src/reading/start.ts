import { MAX_ANSWER_TOKENS, MAX_IMAGE_TOKENS } from '@reimbear/reading'
import { and, eq } from 'drizzle-orm'
import { reading, readingUse } from '../db/accounting-schema.ts'
import type { Tx } from '../db/client.ts'
import { type ReceiptRow, receiptPage } from '../db/expense-schema.ts'
import type { Deps } from '../deps.ts'
import { companyOf } from '../settings/starter.ts'
import { readingsToday, tellBudget, tokensThisMonth } from './budget.ts'
import { hasSeen, limitsOf, lockReadingSettings, readingSettingsOf, stateOf } from './service.ts'

/** The first pages of a receipt, which are the ones that are sent. */
export const MOST_PAGES = 5

/** The rules and the form of the answer go with every receipt: about 12,000 letters, counted as three to a token. */
const INSTRUCTION_TOKENS = 4_000

/**
 * Asks for a receipt to be read once its pages can be seen, in the transaction that says so. Nothing is written when
 * the company has no key that works, or when the person was not told yet who receives the images.
 *
 * The most that the reading can take is reserved in the budget first. When there is no room for it, a failed reading
 * says why the person types the fields.
 */
export async function afterPrepared(tx: Tx, deps: Deps, receipt: ReceiptRow): Promise<void> {
  const { companyId, id: receiptId, ownerId } = receipt
  // Most companies without a key are done here, without waiting for a lock.
  if (stateOf(deps, await readingSettingsOf(tx, companyId)) !== 'working') return
  if (!(await hasSeen(tx, companyId, ownerId))) return

  const settings = await lockReadingSettings(tx, companyId)
  if (stateOf(deps, settings) !== 'working') return
  const { provider } = settings
  const { monthlyTokenLimit: limit, dailyPerPerson } = limitsOf(deps, settings)
  const company = await companyOf(tx, companyId)
  const pages = await tx.$count(
    receiptPage,
    and(eq(receiptPage.companyId, companyId), eq(receiptPage.receiptId, receiptId)),
  )
  const reservedTokens = Math.min(pages, MOST_PAGES) * MAX_IMAGE_TOKENS + INSTRUCTION_TOKENS + MAX_ANSWER_TOKENS

  const refuse = (reason: 'person-budget' | 'company-budget') =>
    tx.insert(reading).values({ companyId, receiptId, provider, state: 'failed', reason, finishedAt: new Date() })
  if ((await readingsToday(tx, company, ownerId)) >= dailyPerPerson) {
    await refuse('person-budget')
    return
  }
  if ((await tokensThisMonth(tx, company)) + reservedTokens > limit) {
    await refuse('company-budget')
    await tellBudget(tx, deps, company, limit, 100)
    return
  }

  const [made] = await tx.insert(reading).values({ companyId, receiptId, provider }).returning({ id: reading.id })
  if (!made) throw new Error('The reading was not made')
  await tx.insert(readingUse).values({ companyId, readingId: made.id, personId: ownerId, reservedTokens })
  await deps.outbox.queueJob(tx, { kind: 'reading.run', companyId, readingId: made.id })
}
