import { minorDigits, spreadsheetText } from '@reimbear/core'
import { encodeUtf8, encodeWindows1252, toWindows1252Text } from './encoding.ts'
import type { Entry, EntryLine } from './entries.ts'
import { compactDate, decimalText } from './values.ts'

type Value = string | null | { date: string } | { amount: number; digits: number }

const FIELDS = {
  number: ({ number }) => ({ amount: number, digits: 0 }),
  journal: ({ journal }) => journal,
  journalName: ({ journalName }) => journalName,
  date: ({ date }) => ({ date }),
  receiptDate: ({ receiptDate }) => ({ date: receiptDate }),
  receiptRef: ({ receiptRef }) => receiptRef,
  text: ({ text }) => text,
  account: (_, { account }) => account,
  accountName: (_, { accountName }) => accountName,
  employeeId: ({ employee }) => employee.id,
  employeeName: ({ employee }) => employee.name,
  project: (_, { project }) => project,
  /** In percent: 8.1% is `8.10`. */
  vatRate: (_, { vatRate }) => (vatRate === null ? null : { amount: vatRate, digits: 2 }),
  /** Empty when the line is a credit. */
  debit: ({ currency }, { debit }) => (debit === 0 ? null : { amount: debit, digits: minorDigits(currency) }),
  /** Empty when the line is a debit. */
  credit: ({ currency }, { credit }) => (credit === 0 ? null : { amount: credit, digits: minorDigits(currency) }),
  /** The signed amount: positive for a debit, negative for a credit. */
  amount: ({ currency }, { debit, credit }) => ({ amount: debit - credit, digits: minorDigits(currency) }),
  currency: ({ currency }) => currency,
  /** Only on the employee's line, signed like `amount`. */
  originalAmount: (_, { original }) => original && { amount: original.amount, digits: minorDigits(original.currency) },
  originalCurrency: (_, { original }) => original?.currency ?? null,
  expenseId: ({ expenseId }) => expenseId,
  reportId: ({ reportId }) => reportId,
} satisfies Record<string, (entry: Entry, line: EntryLine) => Value>

/** What a column of a CSV file can hold. */
export type EntryField = keyof typeof FIELDS

/** Every field that a column can hold, for the settings of a company. */
export const ENTRY_FIELDS = Object.keys(FIELDS) as readonly EntryField[]

export type CsvFormat = {
  columns: readonly { header: string; field: EntryField }[]
  delimiter: ',' | ';' | '\t'
  decimal: '.' | ','
  dates: 'YYYY-MM-DD' | 'DD.MM.YYYY' | 'DD/MM/YYYY' | 'YYYYMMDD'
  /** `debit-credit` wants the columns `debit` and `credit`; `signed` wants the column `amount`. */
  amounts: 'debit-credit' | 'signed'
  encoding: 'utf-8' | 'utf-8-bom' | 'windows-1252'
  headerRow: boolean
}

const COLUMNS: CsvFormat['columns'] = [
  { header: 'Number', field: 'number' },
  { header: 'Journal', field: 'journal' },
  { header: 'Date', field: 'date' },
  { header: 'Receipt date', field: 'receiptDate' },
  { header: 'Receipt', field: 'receiptRef' },
  { header: 'Account', field: 'account' },
  { header: 'Account name', field: 'accountName' },
  { header: 'Text', field: 'text' },
  { header: 'Employee', field: 'employeeName' },
  { header: 'Project', field: 'project' },
  { header: 'VAT rate', field: 'vatRate' },
  { header: 'Debit', field: 'debit' },
  { header: 'Credit', field: 'credit' },
  { header: 'Currency', field: 'currency' },
]

const DEFAULT: CsvFormat = {
  columns: COLUMNS,
  delimiter: ',',
  decimal: '.',
  dates: 'YYYY-MM-DD',
  amounts: 'debit-credit',
  encoding: 'utf-8',
  headerRow: true,
}

/** Starting points, which a company then adapts to its accounting software. */
export const CSV_FORMATS = {
  default: DEFAULT,
  // Excel reads accents in UTF-8 only when the file starts with a byte order mark.
  swiss: { ...DEFAULT, delimiter: ';', dates: 'DD.MM.YYYY', encoding: 'utf-8-bom' },
  french: { ...DEFAULT, delimiter: ';', decimal: ',', dates: 'DD/MM/YYYY', encoding: 'windows-1252' },
  german: { ...DEFAULT, delimiter: ';', decimal: ',', dates: 'DD.MM.YYYY', encoding: 'windows-1252' },
} as const satisfies Record<string, CsvFormat>

/**
 * The entries as a CSV file of https://www.rfc-editor.org/rfc/rfc4180, one row for each line of an entry. No text
 * can run as a formula in a spreadsheet, even one that opens the file with another separator.
 */
export function buildCsv(entries: readonly Entry[], format: CsvFormat): Uint8Array {
  requireAmounts(format)
  const { columns } = format
  const rows = entries.flatMap((entry) =>
    entry.lines.map((line) => columns.map(({ field }) => cellOf(FIELDS[field](entry, line), format))),
  )
  if (format.headerRow) rows.unshift(columns.map(({ header }) => cellOf(header, format)))
  const file = rows.map((cells) => `${cells.join(format.delimiter)}\r\n`).join('')
  if (format.encoding === 'windows-1252') return encodeWindows1252(file)
  return encodeUtf8(format.encoding === 'utf-8-bom' ? `\ufeff${file}` : file)
}

function requireAmounts({ columns, amounts }: CsvFormat): void {
  const has = (field: EntryField) => columns.some((column) => column.field === field)
  if (amounts === 'signed' && (!has('amount') || has('debit') || has('credit'))) {
    throw new RangeError('A format with signed amounts has the column amount, without debit and credit')
  }
  if (amounts === 'debit-credit' && (!has('debit') || !has('credit') || has('amount'))) {
    throw new RangeError('A debit-credit format has the columns debit and credit, without amount')
  }
}

function cellOf(value: Value, format: CsvFormat): string {
  if (value === null) return ''
  if (typeof value === 'string') {
    const text = harmless(value, format.encoding)
    // Whatever the separator of the file, so that opening it with another one does not move the columns.
    return /[,;\t"\r\n]/.test(text) ? quoted(text) : text
  }
  const text =
    'date' in value ? dateText(value.date, format.dates) : decimalText(value.amount, value.digits, format.decimal)
  return text.includes(format.delimiter) ? quoted(text) : text
}

function quoted(text: string): string {
  return `"${text.replaceAll('"', '""')}"`
}

/** The text without formulas, in the characters of the encoding. */
function harmless(value: string, encoding: CsvFormat['encoding']): string {
  const text = spreadsheetText(value)
  // Asked again after the change of characters, because a look-alike can become one of the signs.
  return encoding === 'windows-1252' ? spreadsheetText(toWindows1252Text(text)) : text
}

function dateText(date: string, dates: CsvFormat['dates']): string {
  if (dates === 'YYYY-MM-DD') return date
  if (dates === 'YYYYMMDD') return compactDate(date)
  return date
    .split('-')
    .reverse()
    .join(dates === 'DD/MM/YYYY' ? '/' : '.')
}
