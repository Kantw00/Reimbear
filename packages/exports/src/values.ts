/** Refuses a date that is not a real day written `YYYY-MM-DD`. */
export function requireDate(date: string, what: string): void {
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null
  // JavaScript reads 30 February as 2 March, so the day has to survive the round trip.
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new RangeError(`${what} ${JSON.stringify(date)} is not a date written YYYY-MM-DD`)
  }
}

/** `2026-11-30` as `20261130`. */
export function compactDate(date: string): string {
  return date.replaceAll('-', '')
}

/** A whole number of smallest units as a decimal text: 4650 with two digits is `46.50`. It never computes a fraction. */
export function decimalText(amount: number, digits: number, separator: '.' | ','): string {
  const text = String(Math.abs(amount)).padStart(digits + 1, '0')
  const sign = amount < 0 ? '-' : ''
  if (digits === 0) return sign + text
  return `${sign}${text.slice(0, -digits)}${separator}${text.slice(-digits)}`
}
