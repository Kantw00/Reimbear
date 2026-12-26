import { CSV_FORMATS, type CsvFormat, type EntryField } from '@reimbear/exports'

/** What accounting software of a country usually reads. The server writes the same for a company that did not choose. */
const OF_COUNTRY: Partial<Record<string, CsvFormat>> = {
  AT: CSV_FORMATS.german,
  CH: CSV_FORMATS.swiss,
  DE: CSV_FORMATS.german,
  FR: CSV_FORMATS.french,
}

export const formatOfCountry = (country: string): CsvFormat => OF_COUNTRY[country] ?? CSV_FORMATS.default

/** The habits to start from, by the country that they are named after. `default` belongs to none. */
export const HABITS = {
  CH: CSV_FORMATS.swiss,
  FR: CSV_FORMATS.french,
  DE: CSV_FORMATS.german,
  default: CSV_FORMATS.default,
}
export type Habit = keyof typeof HABITS

type Marks = Pick<CsvFormat, 'delimiter' | 'decimal' | 'dates' | 'encoding'>

const marksOf = ({ delimiter, decimal, dates, encoding }: CsvFormat): Marks => ({ delimiter, decimal, dates, encoding })

export function habitOf(format: CsvFormat): Habit | null {
  const marks = JSON.stringify(marksOf(format))
  return (Object.keys(HABITS) as Habit[]).find((habit) => JSON.stringify(marksOf(HABITS[habit])) === marks) ?? null
}

/** Takes the signs of a habit. The columns and the way of writing amounts stay. */
export const withHabit = (format: CsvFormat, habit: Habit): CsvFormat => ({ ...format, ...marksOf(HABITS[habit]) })

type Column = CsvFormat['columns'][number]

const USUAL: readonly Column[] = CSV_FORMATS.default.columns.flatMap((column) =>
  // One signed amount stands where the two others do.
  column.field === 'debit' ? [column, { header: 'Amount', field: 'amount' as const }] : [column],
)

/** Puts a column in its usual place: before the first of the columns that come after it in our order. */
function withColumn(columns: readonly Column[], field: EntryField): Column[] {
  if (columns.some((column) => column.field === field)) return [...columns]
  const place = USUAL.findIndex((column) => column.field === field)
  const added = USUAL[place]
  if (added === undefined) return [...columns]
  const later = new Set(USUAL.slice(place + 1).map((column) => column.field))
  const before = columns.findIndex((column) => later.has(column.field))
  return before === -1 ? [...columns, added] : columns.toSpliced(before, 0, added)
}

const without = (columns: readonly Column[], ...fields: EntryField[]) =>
  columns.filter(({ field }) => !fields.includes(field))

/** The columns that a file can do without. */
export const OPTIONAL_COLUMNS = [
  'receiptDate',
  'receiptRef',
  'accountName',
  'employeeName',
  'project',
  'vatRate',
  'currency',
] as const satisfies readonly EntryField[]

export const hasColumn = ({ columns }: CsvFormat, field: EntryField) => columns.some((column) => column.field === field)

export function toggleColumn(format: CsvFormat, field: EntryField, isThere: boolean): CsvFormat {
  return { ...format, columns: isThere ? withColumn(format.columns, field) : without(format.columns, field) }
}

/** The server refuses a format whose columns do not go with its way of writing amounts. */
export function withAmounts(format: CsvFormat, amounts: CsvFormat['amounts']): CsvFormat {
  const columns =
    amounts === 'signed'
      ? without(withColumn(format.columns, 'amount'), 'debit', 'credit')
      : without(withColumn(withColumn(format.columns, 'debit'), 'credit'), 'amount')
  return { ...format, amounts, columns }
}
