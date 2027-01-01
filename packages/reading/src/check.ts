import { isAnyCountry, isCountry, isCurrencyCode, plainMerchant } from '@reimbear/core'
import type { Field, Journey, ReadingHints, ReadPlace, ReceiptFields, Tax } from './types.ts'

const OLDEST_YEARS = 2
/** Nobody sells a journey that is further away. */
const FURTHEST_YEARS = 2

/**
 * Doubts the values of a reading that cannot be right. It only lowers `certain`: a doubt of the model stays, and no
 * value is changed. No total is too high: 100,000 is a lunch in Hanoi.
 */
export function reviewReading(fields: ReceiptFields, hints: ReadingHints): ReceiptFields {
  assertDay(hints.today)
  const { country, date, total, currency, taxes, tip, journey } = fields
  const lines = taxes.value ?? []
  // When one amount is more than the total that holds it, one of the two was misread, and nothing tells which.
  const isMoreThanTotal = (amount: number) => amount > 0 && total.value !== null && amount > total.value
  const tooMuchTax = isMoreThanTotal(lines.reduce((sum, { amount }) => sum + amount, 0))
  const tooMuchTip = isMoreThanTotal(tip.value ?? 0)
  // Only there do we know that a tax is a share of the price it was added to. Elsewhere a receipt can print a tax by the
  // litre, or an estimate.
  const hasKnownVat = isCountry(country.value)

  return {
    ...fields,
    country: doubtIf(country, (value) => !isAnyCountry(value)),
    date: doubtIf(date, (value) => value > hints.today || value < yearsBefore(hints.today, OLDEST_YEARS)),
    total: doubtIf(total, (value) => value <= 0 || tooMuchTax || tooMuchTip),
    currency: doubtIf(currency, (value) => !isCurrencyCode(value)),
    taxes: doubtIf(taxes, () => tooMuchTax || (hasKnownVat && !agrees(lines, fields))),
    tip: doubtIf(tip, (value) => value < 0 || tooMuchTip),
    ...(journey && {
      journey: { ...journey, certain: journey.certain && isPossible(journey, date.value, hints.today) },
    }),
  }
}

/** Refuses a day that is not written `YYYY-MM-DD`: every comparison of dates would be wrong without a sign of it. */
export function assertDay(today: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new RangeError('today must be a date written YYYY-MM-DD')
}

function doubtIf<T>(field: Field<T>, isDoubtful: (value: T) => boolean): Field<T> {
  return field.value !== null && isDoubtful(field.value) ? { ...field, certain: false } : field
}

/**
 * Of two days in a wrong order, nothing tells which one was misread. An invoice is never older than its booking. A
 * journey that ends where it starts is a return ticket of which the last place was taken for the destination.
 */
function isPossible({ from, to, bookedOn, departsOn }: Journey, date: string | null, today: string): boolean {
  if (from !== null && to !== null && isSamePlace(from, to)) return false
  if (bookedOn !== null && [today, departsOn, date].some((day) => day !== null && bookedOn > day)) return false
  return (
    departsOn === null ||
    (departsOn >= yearsBefore(today, OLDEST_YEARS) && departsOn <= yearsBefore(today, -FURTHEST_YEARS))
  )
}

/** As far as the texts tell: one city can also be read by its name and by the code of its airport. */
const isSamePlace = (one: ReadPlace, other: ReadPlace) =>
  plainMerchant(one.name) === plainMerchant(other.name) &&
  (one.country === null || other.country === null || one.country === other.country)

function yearsBefore(day: string, years: number): string {
  return `${String(Number(day.slice(0, 4)) - years).padStart(4, '0')}${day.slice(4)}`
}

/**
 * Tells whether the VAT fits the total. A tax and its rate give the price they were taken from, tax included, and these
 * prices must add up to the total, or to the total without the tip, which is taxed in some places and not in others. Any
 * other part without tax is doubted: a misread digit looks the same, and only the employee can tell. When the receipt
 * has a line at 0%, or one without a rate, that part is expected.
 */
function agrees(lines: readonly Tax[], fields: ReceiptFields): boolean {
  if (lines.some(({ rate, amount }) => amount < 0 || (rate !== null && rate < 0) || (rate === 0 && amount !== 0))) {
    return false
  }
  const { value: total } = fields.total
  const { value: currency } = fields.currency
  if (lines.length === 0 || total === null) return true

  // Hungarian receipts print whole forints, whose smallest unit is a hundredth.
  const printedUnit = currency === 'HUF' ? 100n : 1n
  let taxed = 0n
  let tolerance = cashRounding(currency)
  let hasOtherPart = false
  for (const { rate, amount } of lines) {
    if (rate === null || rate === 0) {
      hasOtherPart = true
      continue
    }
    const priceOf = (tax: bigint) => (tax * (10_000n + BigInt(rate))) / BigInt(rate)
    taxed += priceOf(BigInt(amount))
    tolerance += priceOf(printedUnit) + 1n
  }
  const untaxed = BigInt(total) - taxed
  const tip = BigInt(Math.max(fields.tip.value ?? 0, 0))
  return untaxed >= -tolerance && (hasOtherPart || untaxed <= tip + tolerance)
}

/** The most that a total paid in cash moves when it is rounded to the smallest coin: 5 Ft, 1 Kč, 1 kr or 50 øre. */
function cashRounding(currency: string | null): bigint {
  if (currency === 'HUF') return 250n
  if (currency === 'CZK' || currency === 'SEK') return 50n
  if (currency === 'DKK') return 25n
  // Five centimes in Switzerland and in several countries of the euro.
  return 2n
}
