import type { PolicyLevel } from '@reimbear/core'
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import type { Tx } from '../db/client.ts'
import { type expenseRule, policy, policyAmount } from '../db/expense-schema.ts'
import { exceptionOf, type Sheet, type StoredException } from './stored.ts'

type RuleKind = (typeof expenseRule.$inferSelect)['kind']

/** Notes that the policy says something else from today on. A company without one has nothing to note. */
export async function touchPolicy(tx: Tx, companyId: string): Promise<void> {
  await tx.update(policy).set({ changedAt: new Date() }).where(eq(policy.companyId, companyId))
}

/** Takes away what teams have in place of a limit that is gone, and gives it back for the history. */
export async function dropLimitExceptions(
  tx: Tx,
  companyId: string,
  { categoryId, unit }: Pick<Sheet['limits'][number], 'categoryId' | 'unit'>,
): Promise<StoredException[]> {
  const gone = await tx
    .delete(policyAmount)
    .where(
      and(
        eq(policyAmount.companyId, companyId),
        isNotNull(policyAmount.teamId),
        eq(policyAmount.categoryId, categoryId),
        eq(policyAmount.unit, unit),
      ),
    )
    .returning()
  return gone.flatMap(exceptionOf)
}

/** What a change of a rule took away with it, for the entry of that change in the history. */
type TakenAway = {
  exceptions?: StoredException[]
  /** The rule that informed or was off. Without a level, it was off. */
  replaced?: { level: PolicyLevel | null; amount?: number; days?: number }
}

/**
 * Follows a change of a rule that was made without the sheet, which shows the rule too. Whoever has the sheet open has
 * to read it again, also when it is the first one and there is no policy yet. A rule that is added takes the place of
 * the one that informed or was off.
 */
export async function followRule(
  tx: Tx,
  companyId: string,
  { kind, categoryId }: { kind: RuleKind; categoryId: string | null },
  change: 'added' | 'changed' | 'removed',
): Promise<TakenAway> {
  const [before] = await tx.select().from(policy).where(eq(policy.companyId, companyId))
  const emptied = {
    limit: {},
    'receipt-required': { receiptLevel: null, receiptAbove: null },
    'max-delay': { delayLevel: null, delayDays: null },
    duplicate: { duplicateLevel: null },
  }[kind]
  await tx
    .insert(policy)
    .values({ companyId, isSet: false })
    .onConflictDoUpdate({
      target: policy.companyId,
      set: { version: sql`${policy.version} + 1`, changedAt: new Date(), ...(change === 'added' && emptied) },
    })
  if (change === 'removed' && categoryId !== null) {
    const exceptions = await dropLimitExceptions(tx, companyId, { categoryId, unit: 'expense' })
    return exceptions.length > 0 ? { exceptions } : {}
  }
  if (change !== 'added') return {}
  const replaced =
    categoryId === null ? before && replacedOf(before, kind) : await replacedLimit(tx, companyId, categoryId)
  return replaced ? { replaced } : {}
}

/** What the policy said of a rule that is not a limit, when it said anything. */
function replacedOf(row: typeof policy.$inferSelect, kind: RuleKind): TakenAway['replaced'] {
  const { receiptLevel, receiptAbove, delayLevel, delayDays, duplicateLevel } = row
  if (kind === 'receipt-required' && receiptAbove !== null) return { level: receiptLevel, amount: receiptAbove }
  if (kind === 'max-delay' && delayDays !== null) return { level: delayLevel, days: delayDays }
  return kind === 'duplicate' && duplicateLevel !== null ? { level: duplicateLevel } : undefined
}

/** Takes away the limit for one expense that informed or was off. */
async function replacedLimit(tx: Tx, companyId: string, categoryId: string): Promise<TakenAway['replaced']> {
  const [gone] = await tx
    .delete(policyAmount)
    .where(
      and(
        eq(policyAmount.companyId, companyId),
        isNull(policyAmount.teamId),
        eq(policyAmount.categoryId, categoryId),
        eq(policyAmount.unit, 'expense'),
      ),
    )
    .returning({ level: policyAmount.level, amount: policyAmount.amount })
  return gone && gone.amount !== null ? { level: gone.level, amount: gone.amount } : undefined
}

/** The rules of a sheet that keep an expense back, with what they say. */
export function blockingRules({ meals, guests, hotels, limits, receipt, delay, duplicate }: Sheet): unknown[] {
  return [
    ...Object.entries({ meals, guests, hotels, receipt, delay, duplicate }).filter(
      ([, { level }]) => level === 'block',
    ),
    ...limits.filter(({ level }) => level === 'block'),
  ]
}

/** What happens above the amount of a team: the same as for everybody. */
export function levelOf(
  sheet: Sheet,
  { subject, categoryId, unit }: Pick<StoredException, 'subject' | 'categoryId' | 'unit'>,
): PolicyLevel | null {
  switch (subject) {
    case 'night':
      return sheet.hotels.level
    case 'guests':
      return sheet.guests.level
    case 'short-flight':
      return sheet.shortFlight.level
    case 'long-flight':
      return sheet.longFlight.level
    case 'limit':
      return sheet.limits.find((limit) => limit.categoryId === categoryId && limit.unit === unit)?.level ?? null
    default:
      return sheet.meals.level
  }
}
