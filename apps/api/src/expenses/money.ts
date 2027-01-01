import { convert } from '@reimbear/core'
import type { Tx } from '../db/client.ts'
import type { ExpenseRow } from '../db/expense-schema.ts'
import { ApiError } from '../errors.ts'
import { type Rate, rateFor } from '../rates/rates.ts'

/** The largest amount that the database takes, in the smallest unit of a currency. */
export const MAX_AMOUNT = 10_000_000_000_000

/** What the person knows better than the official rate: what their card was charged, or the rate they paid. */
export type OwnRate = { charged: number } | { typed: string }

/** What was paid, as far as it is known, and the currency of the company. */
export type Paid = { amount: number | null; currency: string | null; day: string | null; companyCurrency: string }

export type Converted = Pick<ExpenseRow, 'companyAmount' | 'rate' | 'rateSource' | 'rateDay'>

/**
 * Converts what was paid into the currency of the company. `companyAmount` is null while something is missing: a part
 * of the expense, an official rate, or an amount that does not round to zero, which nobody could book.
 */
export async function convertPaid(tx: Tx, paid: Paid, own: OwnRate | null): Promise<Converted> {
  const { amount, currency, day, companyCurrency } = paid
  if (currency === companyCurrency) return { companyAmount: amount, rate: '1', rateSource: 'same', rateDay: null }
  if (own && 'charged' in own) return { companyAmount: own.charged, rate: null, rateSource: 'card', rateDay: null }
  const companyAmountAt = (rate: string) =>
    amount === null || currency === null ? null : bookable(amount, currency, companyCurrency, rate)
  if (own) return { companyAmount: companyAmountAt(own.typed), rate: own.typed, rateSource: 'typed', rateDay: null }

  const official =
    currency === null || day === null ? null : await rateFor(tx, { from: currency, to: companyCurrency, day })
  if (!official) return { companyAmount: null, rate: null, rateSource: null, rateDay: null }
  const { rate, source, day: rateDay } = official
  return { companyAmount: companyAmountAt(rate), rate, rateSource: source, rateDay }
}

function bookable(amount: number, from: string, to: string, rate: string): number | null {
  const converted = convertOrRefuse(amount, from, to, rate)
  return converted === 0 ? null : converted
}

function convertOrRefuse(amount: number, from: string, to: string, rate: string): number {
  let converted: number
  try {
    converted = convert(amount, from, to, rate)
  } catch (error) {
    // The rate was checked before, so only a result that a number cannot hold is left.
    if (error instanceof RangeError) throw new ApiError(400, 'INVALID_REQUEST')
    throw error
  }
  if (converted > MAX_AMOUNT) throw new ApiError(400, 'INVALID_REQUEST')
  return converted
}

/** What is odd about an amount that the person converted, with the official rate that it is far from. */
export type OwnRateFlag = { kind: 'charged-far-from-rate'; official: Rate } | { kind: 'rate-not-verified' }

/** What an amount that the person converted is, beside the official rate of its day. */
export async function judgeOwnRate(
  tx: Tx,
  { row, companyCurrency }: { row: ExpenseRow; companyCurrency: string },
): Promise<OwnRateFlag | null> {
  const { amount, currency, companyAmount, spentOn: day, rateSource } = row
  if (rateSource !== 'card' && rateSource !== 'typed') return null
  if (amount === null || currency === null || companyAmount === null || day === null) return null
  const official = await rateFor(tx, { from: currency, to: companyCurrency, day })
  if (!official) return { kind: 'rate-not-verified' }
  return isFar(companyAmount, convert(amount, currency, companyCurrency, official.rate))
    ? { kind: 'charged-far-from-rate', official }
    : null
}

/** More than 5% away. One unit is always allowed: for a few cents, rounding alone is more than 5%. */
function isFar(companyAmount: number, expected: number): boolean {
  const difference = Math.abs(companyAmount - expected)
  return difference > 1 && BigInt(difference) * 100n > BigInt(expected) * 5n
}
