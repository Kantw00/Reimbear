import type { Allowed, AmountAnswer, BookingAnswer, Meal, MissingFact, SumPart } from '@reimbear/core'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { Tx } from '../db/client.ts'
import { type ExpenseRow, expense, mileageTrip } from '../db/expense-schema.ts'

// What the policy says of an expense: as it is kept when the expense is sent, and as it is shown.

/**
 * How many expenses of a sum are named, the last ones. A person can have thousands in a year, and each of them would
 * name all the others. What the rest comes to is what is missing to `counted`.
 */
const MOST_PARTS = 20

/** A limit without the name of its city, which is that of the expense: the erasure looks for it there. */
type KeptLimit = Omit<Allowed, 'city' | 'cityId'>
type KeptAmount = Pick<AmountAnswer, 'rule' | 'level' | 'missing'> & {
  /** Of a further limit: the category that it is for, which accounting can change afterwards. */
  category: string | null
  allowed: KeptLimit[]
  /** By how much the limit with this unit is exceeded. */
  above: { unit: Allowed['unit']; excess: number; percent: number | null } | null
}
/** One answer for each rule that applies. Amounts are in `currency`, that of the company. */
export type PolicyAnswers = { currency: string; amounts: KeptAmount[]; booking: BookingAnswer | null }

/** An expense in a sum, as its owner knows it. */
type ShownPart = { expenseId: string; name: string | null; spentOn: string | null; meal: Meal | null; amount: number }
type ShownLimit = Omit<KeptLimit, 'parts'> & { city: string | null; parts?: ShownPart[] }
export type ShownPolicy = {
  currency: string
  amounts: (Omit<KeptAmount, 'allowed'> & { allowed: ShownLimit[] })[]
  booking: (Omit<BookingAnswer, 'length'> & { flight: BookingAnswer['length'] }) | null
}

export function keptAmount(
  { rule, level, missing, allowed, above }: AmountAnswer,
  category: string | null,
): KeptAmount {
  return {
    ...{ rule, level, missing, category: rule === 'limit' ? category : null },
    allowed: allowed.map(({ city: _, cityId: _id, parts, ...limit }) => ({
      ...limit,
      parts: parts.slice(-MOST_PARTS),
    })),
    above: above && { unit: above.allowed.unit, excess: above.excess, percent: above.percent },
  }
}

/** What stays with an expense that is sent. A rule that only informs leaves no trace. */
export function answersToKeep({ currency, amounts, booking }: PolicyAnswers): PolicyAnswers | null {
  const kept = {
    currency,
    amounts: amounts.filter(({ level }) => level !== 'inform'),
    booking: booking?.level === 'inform' ? null : booking,
  }
  return kept.amounts.length === 0 && kept.booking === null ? null : kept
}

/**
 * What has to be said before an expense can be sent, by the names of its fields: the facts without which a rule that
 * blocks is not checked. Leaving a field empty would pass it otherwise. A city that was entered is never asked for: the
 * list may not have it, and there would be no true answer.
 */
export const factsToGive = (
  { city }: Pick<ExpenseRow, 'city'>,
  answers: PolicyAnswers | null | undefined,
): MissingFact[] => {
  const missing = (answers?.amounts ?? []).flatMap((each) => (each.level === 'block' ? each.missing : []))
  return [...new Set(missing)].filter((fact) => fact !== 'city' || city === null)
}

/** Of an expense that was sent: whether something was missing to check it. It is no finding, and not "within" either. */
export const wasNotChecked = sql<boolean>`coalesce(
  jsonb_path_exists(${expense.policyAnswers}, '$.amounts[*].missing[*]')
  or jsonb_path_exists(${expense.policyAnswers}, '$.booking.missing[*]'), false)`

/** What each expense in these sums is called, and what it is now. Call it for their owner alone. */
export async function partsIn(
  tx: Tx,
  { companyId, userId }: { companyId: string; userId: string },
  answers: readonly (PolicyAnswers | null)[],
): Promise<NamedParts> {
  const limits = answers.flatMap((each) => each?.amounts ?? []).flatMap(({ allowed }) => allowed)
  const ids = [...new Set(limits.flatMap(({ parts }) => parts.map(({ id }) => id)))]
  if (ids.length === 0) return new Map()
  const rows = await tx
    .select({
      ...{ id: expense.id, merchant: expense.merchant, latin: expense.merchantLatin },
      ...{ spentOn: expense.spentOn, amount: expense.companyAmount },
      ...{ from: mileageTrip.fromPlace, to: mileageTrip.toPlace },
    })
    .from(expense)
    .leftJoin(mileageTrip, and(eq(mileageTrip.companyId, expense.companyId), eq(mileageTrip.expenseId, expense.id)))
    .where(and(eq(expense.companyId, companyId), eq(expense.ownerId, userId), inArray(expense.id, ids)))
  return new Map(
    rows.map(({ id, spentOn, amount, merchant, latin, from, to }) => [
      id,
      { spentOn, amount, name: merchant ?? latin ?? (from === null ? null : `${from} – ${to}`) },
    ]),
  )
}

type NamedParts = ReadonlyMap<string, { name: string | null; spentOn: string | null; amount: number | null }>

/** The answers as they are shown. Without `parts`, for anybody but the owner, a sum does not say what is in it. */
export function shownPolicy(
  { city }: Pick<ExpenseRow, 'city'>,
  answers: PolicyAnswers | null,
  named?: NamedParts,
): ShownPolicy | null {
  if (answers === null) return null
  const { currency, amounts, booking } = answers
  // One that came back may be something else by now: its name of today would not be that of what was counted.
  const nameOf = ({ id, spentOn, amount }: SumPart) => {
    const now = named?.get(id)
    return now?.spentOn === spentOn && now.amount === amount ? now.name : null
  }
  return {
    currency,
    amounts: amounts.map(({ allowed, ...answer }) => ({
      ...answer,
      allowed: allowed.map(({ parts, ...limit }) => ({
        ...limit,
        city: limit.by === 'city' ? city : null,
        ...(named && {
          parts: parts.map(({ id, ...part }) => ({ expenseId: id, name: nameOf({ id, ...part }), ...part })),
        }),
      })),
    })),
    booking: booking && shownBooking(booking),
  }
}

const shownBooking = ({ length: flight, ...booking }: BookingAnswer) => ({ ...booking, flight })
