import { isCurrencyCode, minorDigits } from '@reimbear/core'
import type { ReceiptFields } from '@reimbear/reading'
import type { ChangedField, ExpenseFlag, Finding, FullExpense } from '../reports/shapes.ts'

/** A field of an expense beside what was read. `sent` is null while the person has not filled it in. */
type Compared = {
  field: ChangedField['field']
  /** Its name in a reading, which is also the one that the person confirms. Null for one that is never doubted. */
  name: 'merchant' | 'country' | 'date' | 'total' | 'currency' | 'taxes' | null
  read: string | null
  sent: string | null
}

/**
 * What whoever approves an expense is told of its reading: the fields that the person changed, those that they confirmed
 * although the reading doubted them, and those where nothing was read. An expense whose receipt was not read at all is
 * typed by hand as a whole, and no field is named. Where receipts are not read, that is every expense, and says nothing:
 * no one could be approved together with others any more. A form starts with the country and the currency of the company,
 * so these two alone are nothing that anyone typed. `home` is the country whose taxes are in the lines, by rate: that of
 * the company, or null when it keeps them as printed.
 */
export function readingFindings(full: FullExpense, home: string | null, areReceiptsRead: boolean): Finding[] {
  const { row, reading } = full
  if (row.receiptId === null) return []
  const isStarted = [row.merchant, row.merchantLatin, row.spentOn, row.amount].some((value) => value !== null)
  if (!reading) return areReceiptsRead && isStarted ? [flag('typed-by-hand')] : []

  const changed: ChangedField[] = []
  const confirmed: ChangedField[] = []
  const typed: ChangedField[] = []
  for (const { field, name, read, sent } of compare(full, reading, home)) {
    if (sent === null) continue
    if (read === null) {
      // Without taxes there is nothing that anyone typed.
      if (sent !== '') typed.push({ field, read, sent })
    } else if (!isSame(field, read, sent)) changed.push({ field, read, sent })
    else if (name !== null && !reading[name].certain && row.confirmedFields.includes(name))
      confirmed.push({ field, read, sent })
  }
  return [
    ...(changed.length > 0 ? [flag('differs-from-reading', changed)] : []),
    ...(confirmed.length > 0 ? [flag('doubted-by-reading', confirmed)] : []),
    ...(isStarted && typed.length > 0 ? [flag('typed-by-hand', typed)] : []),
  ]
}

const flag = (kind: ExpenseFlag, fields?: ChangedField[]): Finding => ({
  kind,
  level: 'warn',
  rule: null,
  ...(fields && { detail: { fields } }),
  otherExpenseId: null,
  explanation: null,
})

function compare(full: FullExpense, reading: ReceiptFields, home: string | null): Compared[] {
  const { row } = full
  const { currency } = reading
  return [
    { field: 'merchant', name: 'merchant', read: oneLine(reading.merchant.value), sent: oneLine(row.merchant) },
    // The accounts and whoever does not read the script of the receipt go by this name.
    {
      field: 'merchantLatin',
      name: null,
      read: oneLine(reading.merchantLatin),
      sent: oneLine(row.merchantLatin),
    },
    { field: 'country', name: 'country', read: reading.country.value, sent: row.country },
    { field: 'spentOn', name: 'date', read: reading.date.value, sent: row.spentOn },
    { field: 'currency', name: 'currency', read: currency.value, sent: row.currency },
    {
      field: 'amount',
      name: 'total',
      read: decimalText(reading.total.value, currency.value),
      sent: decimalText(row.amount, row.currency),
    },
    { field: 'taxes', name: 'taxes', read: taxText(reading.taxes.value, currency.value), sent: sentTaxes(full, home) },
  ]
}

/** The same amount in a currency with other decimals is the same number: only the currency was changed. */
function isSame(field: ChangedField['field'], read: string, sent: string): boolean {
  if (field !== 'amount' && field !== 'taxes') return read === sent
  const short = (text: string) => text.replace(/(\.\d*?)0+(?=,|$)/g, '$1').replace(/\.(?=,|$)/g, '')
  return short(read) === short(sent)
}

/** A name as a person types it: a receipt can print it on two lines. */
function oneLine(name: string | null): string | null {
  return name === null ? null : name.normalize('NFC').replace(/\s+/g, ' ').trim()
}

/** 4650 centimes are `46.50`. A currency that is not known has two decimals, as in a reading. */
function decimalText(amount: number | null, currency: string | null): string | null {
  if (amount === null) return null
  const digits = currency !== null && isCurrencyCode(currency) ? minorDigits(currency) : 2
  const units = String(Math.abs(amount)).padStart(digits + 1, '0')
  const whole = units.slice(0, units.length - digits)
  return `${amount < 0 ? '-' : ''}${whole}${digits === 0 ? '' : `.${units.slice(-digits)}`}`
}

/** By rate, the VAT is in the lines, which a draft can lack. Elsewhere the taxes are as printed. */
function sentTaxes({ row, lines, taxes }: FullExpense, home: string | null): string | null {
  if (row.country === null || lines.length === 0) return null
  const sent = row.country === home ? lines.map(({ vatRate, vat }) => ({ rate: vatRate, amount: vat })) : taxes
  return taxText(sent, row.currency)
}

/** The tax at each rate, from the lowest: `2.6% 0.26, 8.1% 3.48`. Empty when there is none. */
function taxText(
  taxes: readonly { rate: number | null; amount: number }[] | null,
  currency: string | null,
): string | null {
  if (taxes === null) return null
  const byRate = new Map<number | null, number>()
  for (const { rate, amount } of taxes) byRate.set(rate, (byRate.get(rate) ?? 0) + amount)
  return [...byRate]
    .filter(([, amount]) => amount !== 0)
    .sort(([a], [b]) => (a ?? -1) - (b ?? -1))
    .map(([rate, amount]) => `${rate === null ? '' : `${rate / 100}% `}${decimalText(amount, currency)}`)
    .join(', ')
}
