import { ApiError } from '../errors.ts'
import { closed, flag, lineOf } from './schemas.ts'

// The format of the CSV file for the accounting software, as `CsvFormat` of @reimbear/exports has it. A test compares
// the two.

const ENTRY_FIELDS = [
  'number',
  'journal',
  'journalName',
  'date',
  'receiptDate',
  'receiptRef',
  'text',
  'account',
  'accountName',
  'employeeId',
  'employeeName',
  'project',
  'vatRate',
  'debit',
  'credit',
  'amount',
  'currency',
  'originalAmount',
  'originalCurrency',
  'expenseId',
  'reportId',
]

const oneOf = (...values: string[]) => ({ type: 'string', enum: values })

const PROPERTIES = {
  columns: {
    type: 'array',
    minItems: 1,
    maxItems: 50,
    items: closed({ header: { type: 'string' }, field: oneOf(...ENTRY_FIELDS) }, ['header', 'field']),
  },
  delimiter: oneOf(',', ';', '\t'),
  decimal: oneOf('.', ','),
  dates: oneOf('YYYY-MM-DD', 'DD.MM.YYYY', 'DD/MM/YYYY', 'YYYYMMDD'),
  amounts: oneOf('debit-credit', 'signed'),
  encoding: oneOf('utf-8', 'utf-8-bom', 'windows-1252'),
  headerRow: flag,
}

export const exportFormatSchema = closed(PROPERTIES, Object.keys(PROPERTIES))

export type SentFormat = { columns: { header: string; field: string }[]; amounts: 'debit-credit' | 'signed' }

/** Reads a format that matched its schema. Throws 400 `INVALID_REQUEST` for one that no file can be made with. */
export function readExportFormat<T extends SentFormat>(format: T): T {
  const has = (field: string) => format.columns.some((column) => column.field === field)
  const isSigned = format.amounts === 'signed'
  if (has('amount') !== isSigned || has('debit') === isSigned || has('credit') === isSigned) {
    throw new ApiError(400, 'INVALID_REQUEST')
  }
  return { ...format, columns: format.columns.map(({ header, field }) => ({ header: lineOf(header, 100), field })) }
}
