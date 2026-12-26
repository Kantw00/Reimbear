import type { paths } from '@reimbear/api-types'
import { spreadsheetText } from '@reimbear/core'

export type ForeignTax =
  paths['/api/review/foreign-taxes']['get']['responses'][200]['content']['application/json']['taxes'][number]

/** The mark that tells a spreadsheet that the file is in UTF-8. */
const BYTE_ORDER_MARK = '\ufeff'

function cell(value: string | number | null): string {
  if (typeof value === 'number') return String(value)
  // A label comes from a receipt, and a spreadsheet would run one that looks like a formula.
  const text = spreadsheetText(value ?? '')
  return /[",;\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

/** 1192 with two decimals is `11.92`: a number for any program, whatever the language of the page. */
function decimal(amount: number, digits: number): string {
  const units = String(Math.abs(amount)).padStart(digits + 1, '0')
  const whole = units.slice(0, units.length - digits)
  return `${amount < 0 ? '-' : ''}${whole}${digits === 0 ? '' : `.${units.slice(-digits)}`}`
}

/** The taxes as a CSV file, one line for each. */
export function taxesFile(taxes: readonly ForeignTax[], headers: readonly string[]): string {
  const rows = taxes.map(({ country, currency, currencyDigits, label, rate, expenses, amount }) =>
    [
      ...[cell(country), cell(currency), cell(label), cell(rate === null ? null : rate / 100), cell(expenses)],
      decimal(amount, currencyDigits ?? 2),
    ].join(','),
  )
  return BYTE_ORDER_MARK + [headers.map(cell).join(','), ...rows, ''].join('\r\n')
}
