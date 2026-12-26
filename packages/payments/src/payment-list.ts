import { spreadsheetText } from '@reimbear/core'
import { checkBatch, decimalAmount, type FileRules, type PaymentBatch, referenceOf } from './batch.ts'
import { swissText } from './text.ts'

// The list keeps every character, so the widest of our conversions tells whether a name can be seen at all.
const RULES: FileRules = {
  highestAmount: Number.MAX_SAFE_INTEGER,
  mostPayments: Number.POSITIVE_INFINITY,
  text: swissText,
  partyProblems: () => [],
}

/**
 * Writes a batch as a list for a spreadsheet, for the currencies that have no credit transfer file yet. It is a CSV
 * file as RFC 4180 describes it (https://www.rfc-editor.org/rfc/rfc4180), with commas and with points in the amounts.
 * Throws `InvalidBatch`.
 */
export function buildPaymentList(batch: PaymentBatch): string {
  checkBatch(batch, RULES)
  const lines = batch.payments.map(({ id, creditor, amount, text }) => [
    creditor.name,
    creditor.iban,
    decimalAmount(amount, batch.currency),
    batch.currency,
    text,
    referenceOf(id),
  ])
  const table = [['Name', 'IBAN', 'Amount', 'Currency', 'Text', 'End-to-end ID'], ...lines]
  // Without the byte order mark, Excel does not read the file as UTF-8.
  return `\ufeff${table.map((line) => `${line.map(cell).join(',')}\r\n`).join('')}`
}

/** A cell in quotes, which no spreadsheet runs as a formula. */
function cell(value: string): string {
  return `"${spreadsheetText(value).replaceAll('"', '""')}"`
}
