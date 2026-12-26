import type { ReceiptFields } from '@reimbear/reading'

/**
 * Completes the day of a receipt that prints no year: it is the last such day up to `receivedOn`, the day on which the
 * receipt arrived, written YYYY-MM-DD. It stays doubtful, since the receipt can be older than that. The provider is not
 * told what day it is, so only the server can do this.
 */
export function withYear(fields: ReceiptFields, receivedOn: string): ReceiptFields {
  const { date, monthDay } = fields
  if (date.value !== null || monthDay === undefined) return fields
  let year = Number(receivedOn.slice(0, 4))
  // 29 February can be up to eight years back.
  while (`${year}-${monthDay}` > receivedOn || !exists(`${year}-${monthDay}`)) year--
  return { ...fields, date: { value: `${year}-${monthDay}`, certain: false } }
}

/** A day that a month does not have becomes one of the next month. */
function exists(day: string): boolean {
  return new Date(`${day}T00:00:00Z`).toISOString().startsWith(day)
}
