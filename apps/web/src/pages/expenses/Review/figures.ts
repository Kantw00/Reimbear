import { minorDigits } from '@reimbear/core'

/** An amount without the code of its currency, for a column or a field that already says which one it is. */
export function writeFigures(
  amount: number,
  currency: string,
  language: string,
  { grouped = true }: { grouped?: boolean } = {},
): string {
  const digits = minorDigits(currency)
  // As a text, a large amount keeps its last digits.
  const exact = `${amount}e-${digits}` as Intl.StringNumericLiteral
  return new Intl.NumberFormat(language, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    useGrouping: grouped,
  }).format(exact)
}

/** A rate in hundredths of a percent. */
export function writeRate(rate: number, language: string): string {
  return new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 2 }).format(rate / 10_000)
}

/** A day of the calendar, `YYYY-MM-DD`, which is the same day everywhere. Its year is written unless it is this one. */
export function writeDay(day: string, language: string, length: 'short' | 'long' = 'short'): string {
  const isThisYear = day.startsWith(`${new Date().getFullYear()}-`)
  return new Intl.DateTimeFormat(language, {
    day: 'numeric',
    month: length,
    ...((length === 'long' || !isThisYear) && { year: 'numeric' }),
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`))
}

/** The day of a moment, where the person is. */
export function writeMoment(at: string, language: string): string {
  return new Intl.DateTimeFormat(language, { dateStyle: 'long' }).format(new Date(at))
}
