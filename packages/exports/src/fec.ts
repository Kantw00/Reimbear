import { minorDigits, spreadsheetText } from '@reimbear/core'
import { encodeUtf8 } from './encoding.ts'
import type { Entry, EntryLine } from './entries.ts'
import { compactDate, decimalText, requireDate } from './values.ts'

type Cell = (entry: Entry, line: EntryLine, validatedOn: string) => string

/**
 * The fields of article A47 A-1, VII, 1° of the "Livre des procédures fiscales", with their legal names and in their
 * legal order: https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000027804775. The administration explains them
 * at https://bofip.impots.gouv.fr/bofip/9028-PGP.html.
 */
const FIELDS: readonly { name: string; mandatory: boolean; cell: Cell }[] = [
  { name: 'JournalCode', mandatory: true, cell: ({ journal }) => clean(journal) },
  { name: 'JournalLib', mandatory: true, cell: ({ journalName }) => clean(journalName) },
  { name: 'EcritureNum', mandatory: true, cell: ({ number }) => String(number) },
  { name: 'EcritureDate', mandatory: true, cell: ({ date }) => compactDate(date) },
  { name: 'CompteNum', mandatory: true, cell: (_, { account }) => clean(account) },
  { name: 'CompteLib', mandatory: true, cell: (_, { accountName }) => clean(accountName) },
  {
    name: 'CompAuxNum',
    mandatory: false,
    cell: ({ employee }, { kind }) => (kind === 'employee' ? clean(employee.id) : ''),
  },
  {
    name: 'CompAuxLib',
    mandatory: false,
    cell: ({ employee }, { kind }) => (kind === 'employee' ? clean(employee.name) : ''),
  },
  // The field may not stay empty: without a receipt number, the expense gives its own.
  { name: 'PieceRef', mandatory: true, cell: ({ receiptRef, expenseId }) => clean(receiptRef ?? expenseId) },
  { name: 'PieceDate', mandatory: true, cell: ({ receiptDate }) => compactDate(receiptDate) },
  { name: 'EcritureLib', mandatory: true, cell: ({ text }) => clean(text) },
  { name: 'Debit', mandatory: true, cell: ({ currency }, { debit }) => amountText(debit, currency) },
  { name: 'Credit', mandatory: true, cell: ({ currency }, { credit }) => amountText(credit, currency) },
  { name: 'EcritureLet', mandatory: false, cell: () => '' },
  { name: 'DateLet', mandatory: false, cell: () => '' },
  { name: 'ValidDate', mandatory: true, cell: (_, __, validatedOn) => compactDate(validatedOn) },
  {
    name: 'Montantdevise',
    mandatory: false,
    cell: (_, { original }) => (original ? amountText(original.amount, original.currency) : ''),
  },
  { name: 'Idevise', mandatory: false, cell: (_, { original }) => original?.currency ?? '' },
]

/**
 * The entries in the format of the French "fichier des écritures comptables" (FEC), in UTF-8.
 *
 * This file is made to be imported into the accounting software of the company. It is NOT the complete legal file that
 * the company hands to the tax administration: it holds the entries of Reimbear only, without the other journals, the
 * opening balances and the closing entries.
 *
 * The format has no quoting, so a tab, a line break or another control character inside a text becomes a space.
 * No text can run as a formula, because people open the file in a spreadsheet too.
 */
export function buildFec(entries: readonly Entry[], options: { validatedOn: string }): Uint8Array {
  const { validatedOn } = options
  requireDate(validatedOn, 'The day of the validation')
  const rows = entries.flatMap((entry) => {
    requireFrench(entry, validatedOn)
    return entry.lines.map((line) => rowOf(entry, line, validatedOn))
  })
  return encodeUtf8([FIELDS.map(({ name }) => name), ...rows].map((cells) => `${cells.join('\t')}\r\n`).join(''))
}

/**
 * The legal name of the file, `SirenFECAAAAMMJJ` (article A47 A-1, IX), from the SIREN of the company and the day its
 * financial year closes. The law gives no extension.
 */
export function fecFileName(siren: string, closingDate: string): string {
  if (!/^\d{9}$/.test(siren)) throw new RangeError(`A SIREN has nine digits: ${JSON.stringify(siren)}`)
  requireDate(closingDate, 'The closing date')
  return `${siren}FEC${compactDate(closingDate)}`
}

/** Whether a FEC can name the account: the French chart of accounts starts each with three digits. */
export function isFrenchAccount(account: string): boolean {
  return /^\d{3}/.test(account)
}

function requireFrench({ number, date, currency }: Entry, validatedOn: string): void {
  if (currency !== 'EUR') throw new RangeError(`The entry ${number} is in ${currency}: a FEC is in euros`)
  if (validatedOn < date) {
    throw new RangeError(`The entry ${number} of ${date} cannot be validated before, on ${validatedOn}`)
  }
}

function rowOf(entry: Entry, line: EntryLine, validatedOn: string): string[] {
  if (!isFrenchAccount(line.account)) {
    throw new RangeError(`The entry ${entry.number}: a French account starts with three digits, not ${line.account}`)
  }
  return FIELDS.map(({ name, mandatory, cell }) => {
    const text = cell(entry, line, validatedOn)
    if (mandatory && text === '') throw new RangeError(`The entry ${entry.number}: the field ${name} is empty`)
    return text
  })
}

function amountText(amount: number, currency: string): string {
  return decimalText(amount, minorDigits(currency), ',')
}

function clean(text: string): string {
  return spreadsheetText(text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim())
}
