import { isCurrencyCode } from '@reimbear/core'
import { and, between, eq, inArray, max } from 'drizzle-orm'
import type { Tx } from '../db/client.ts'
import { exchangeRate } from '../db/expense-schema.ts'

/** How many units of the second currency one unit of the first is worth, as a decimal text, and who published it. */
export type Rate = { rate: string; day: string; source: 'ecb' | 'ec-monthly' }

/** What was published for a day: how many units of each currency one euro is worth, as decimal texts. */
export type PublishedRates = { day: string; rates: { currency: string; perEuro: string }[] }

/** A file of rates that is not written as expected. Nothing of it is used. */
export class RatesUnreadable extends Error {
  override readonly name = 'RatesUnreadable'
}

/** The first day for which the European Central Bank published rates. The euro began on the first of that month. */
export const FIRST_DAY = '1999-01-04'

/**
 * The days that were asked for in vain and that a source may still have. The next pass of `rates:fetch` empties it. It
 * is kept in memory: a day that a restart forgets is noted again when it is asked for again. It only holds days between
 * the first one and today, so it cannot grow without end.
 */
export const wantedDays = new Set<string>()

/** How far back the last published day may be: over every weekend and holiday of the European Central Bank. */
const DAYS_BACK = 7
const SIGNIFICANT_DIGITS = 10

/**
 * The official rate from one currency to another for a day, or null when none is known. Both sides come from the same
 * source and the same day: the European Central Bank when it has both, else the European Commission.
 *
 * Null can also mean "not yet": the day is then noted, and its rates are fetched within a minute.
 */
export async function rateFor(tx: Tx, input: { from: string; to: string; day: string }): Promise<Rate | null> {
  const { from, to, day } = input
  if (day < FIRST_DAY || !isCurrencyCode(from) || !isCurrencyCode(to)) return null

  const [last] = await tx
    .select({ day: max(exchangeRate.day) })
    .from(exchangeRate)
    .where(and(eq(exchangeRate.source, 'ecb'), between(exchangeRate.day, addDays(day, -DAYS_BACK), day)))
  const ecbDay = last?.day ?? null
  const month = firstOfMonth(day)
  const currentMonth = firstOfMonth(today())
  const monthIsStored = await isStored(tx, month)
  if (day < currentMonth && (ecbDay === null || !monthIsStored)) wantedDays.add(day)

  const daily = ecbDay && (await cross(tx, 'ecb', ecbDay, from, to))
  if (daily) return daily
  if (monthIsStored) return cross(tx, 'ec-monthly', month, from, to)
  // A month that is over was published. The one before it is no answer: the right one is only not here yet.
  return month < currentMonth ? null : cross(tx, 'ec-monthly', monthBefore(month), from, to)
}

async function isStored(tx: Tx, month: string): Promise<boolean> {
  const rows = await tx
    .select({ day: exchangeRate.day })
    .from(exchangeRate)
    .where(and(eq(exchangeRate.source, 'ec-monthly'), eq(exchangeRate.day, month)))
    .limit(1)
  return rows.length > 0
}

async function cross(tx: Tx, source: Rate['source'], day: string, from: string, to: string): Promise<Rate | null> {
  const rows = await tx
    .select({ currency: exchangeRate.currency, perEuro: exchangeRate.perEuro })
    .from(exchangeRate)
    .where(and(eq(exchangeRate.source, source), eq(exchangeRate.day, day), inArray(exchangeRate.currency, [from, to])))
  const perEuro = new Map([['EUR', '1'], ...rows.map((row) => [row.currency, row.perEuro] as const)])
  const [fromPerEuro, toPerEuro] = [perEuro.get(from), perEuro.get(to)]
  if (fromPerEuro === undefined || toPerEuro === undefined) return null
  return { rate: crossRate(fromPerEuro, toPerEuro), day, source }
}

/**
 * How many units of the second currency one unit of the first is worth, from what one euro is worth in each. It has ten
 * significant digits, rounded half up, without zeros at the end.
 */
export function crossRate(from: string, to: string): string {
  const [divisor, dividend] = [positiveDecimal(from), positiveDecimal(to)]
  const a = dividend.digits * 10n ** BigInt(divisor.decimals)
  const b = divisor.digits * 10n ** BigInt(dividend.decimals)
  // The quotient has as many digits before its point as `a` has more than `b`, or one more than that.
  let decimals = SIGNIFICANT_DIGITS - (String(a).length - String(b).length)
  if (scaled(a, b, decimals) >= 10n ** BigInt(SIGNIFICANT_DIGITS)) decimals -= 1
  // One more bit, to round with.
  const digits = (scaled(2n * a, b, decimals) + 1n) / 2n
  if (decimals <= 0) return String(digits * 10n ** BigInt(-decimals))
  const text = String(digits).padStart(decimals + 1, '0')
  return `${text.slice(0, -decimals)}.${text.slice(-decimals)}`.replace(/\.?0+$/, '')
}

/** `a / b`, times ten to the power of `decimals`, without what follows the point. */
function scaled(a: bigint, b: bigint, decimals: number): bigint {
  return decimals >= 0 ? (a * 10n ** BigInt(decimals)) / b : a / (b * 10n ** BigInt(-decimals))
}

function positiveDecimal(text: string): { digits: bigint; decimals: number } {
  const [, whole, fraction = ''] = /^(\d+)(?:\.(\d+))?$/.exec(text) ?? []
  const digits = whole === undefined ? 0n : BigInt(whole + fraction)
  if (digits === 0n) throw new RangeError(`Not a decimal above zero: ${JSON.stringify(text)}`)
  return { digits, decimals: fraction.length }
}

/** Tells whether a text is a rate that the table can hold as it is: above zero, with at most ten decimals. */
export function isStorableRate(text: string): boolean {
  return /^\d{1,10}(\.\d{1,10})?$/.test(text) && /[1-9]/.test(text)
}

/** Today in UTC. A company to the east may be a day ahead for some hours, which changes nothing here. */
export function today(): string {
  return new Date().toISOString().slice(0, 10)
}

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

export function firstOfMonth(day: string): string {
  return `${day.slice(0, 7)}-01`
}

/** The first day of the month before the one that begins on this day. */
export function monthBefore(month: string): string {
  return firstOfMonth(addDays(month, -1))
}
