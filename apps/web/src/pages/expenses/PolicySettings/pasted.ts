import {
  type AnyCountry,
  CURRENCIES_IN_FORCE,
  isCurrencyCode,
  isTwoAmounts,
  parseAmount,
  plainAmount,
  type RegionalLocale,
  type TwoAmounts,
} from '@reimbear/core'
import { typedAmount } from '../configure/format.ts'
import { countriesIn } from '../NewExpense/places.ts'
import { isAmount } from './policyTypes.ts'

// The lines of a spreadsheet as somebody pastes them: a city, its country and an amount, of which the page reads only the
// amount. The server finds the places. Nothing that a line says besides is dropped without a word.

export type PastedLine = {
  /** Its place in the text, from 1. */
  line: number
  city: string
  country: string
  /** As it was typed. */
  typed: string
  amount: number | null
  /** What the amount can mean, as long as the person has not said which: `1,284` in dinars. */
  between: TwoAmounts | null
  /** The currency beside the amount, as it was typed, when it is not the one of the company. */
  foreign: string | null
  /** Commas divide the amount into more columns than one, and nobody can say for sure what it is. */
  isDivided: boolean
}

/** A line that is no place, such as the one with the names of the columns. */
export type LeftOut = { line: number; text: string }

/** What stands after the amount and says nothing that the page understands. */
export type Unread = {
  /** The columns by their names, where each has one. */
  columns: string[]
  /** How many lines have something there, and what the first one has. */
  count: number
  text: string
}

export type Pasted = {
  /** What stands above the names of the columns. */
  titles: LeftOut[]
  /** The names of the columns, when they stand first. */
  names: LeftOut | null
  lines: PastedLine[]
  unread: Unread | null
}

/**
 * The marks that can be that of the decimals or group thousands, and the letters that can be a currency or count
 * thousands and lakhs, with what the person said of each.
 */
export type Mark = '.' | ',' | 'k' | 'l'
export type Marks = Partial<Record<Mark, keyof TwoAmounts>>

type Money = { currency: string; country: AnyCountry }

/** The cells of a row. One in quotes can hold the separator, and a quote that is written twice. */
function divide(row: string, separator: string): string[] {
  const cells: string[] = []
  let cell = ''
  let isQuoted = false
  for (let at = 0; at < row.length; at++) {
    const sign = row[at] ?? ''
    if (isQuoted) {
      if (sign !== '"') cell += sign
      else if (row[at + 1] === '"') {
        cell += sign
        at++
      } else isQuoted = false
    } else if (sign === '"' && cell.trim() === '') {
      cell = ''
      isQuoted = true
    } else if (sign === separator) {
      cells.push(cell.trim())
      cell = ''
    } else cell += sign
  }
  // A quote that nothing closes is a sign like any other.
  return isQuoted ? row.split(separator).map((each) => each.trim()) : [...cells, cell.trim()]
}

// ---------------------------------------------------------------------------------------------------------------------
// Currencies
// ---------------------------------------------------------------------------------------------------------------------

const isMarkOf = (currency: string, mark: string) =>
  mark !== '' && !/\d/.test(mark) && typeof parseAmount(`${mark} 1`, currency) === 'number'

/** No sign of a currency is longer than this. */
const LONGEST_SIGN = 6
const others = new Map<string, boolean>()

/** Whether a text is the code or a sign of a currency, and of no other than that of the company: `EUR`, `€`, `US$`. */
function isForeign(mark: string, currency: string): boolean {
  // A single letter is rather a class or a size.
  if (mark.length > LONGEST_SIGN || /\d|^\p{L}?$/u.test(mark) || isMarkOf(currency, mark)) return false
  const found = others.get(mark)
  if (found !== undefined) return found
  // The sign of two currencies, such as `$`, is not foreign where it is that of the company.
  const isOne = isCurrencyCode(mark) || CURRENCIES_IN_FORCE.some((each) => isMarkOf(each, mark))
  others.set(mark, isOne)
  return isOne
}

/** The words and signs of a cell, without its figures. */
const marksIn = (text: string) => text.split(/[\s\d.,'’()[\]/–—-]+/).filter((mark) => mark !== '')

// ---------------------------------------------------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------------------------------------------------

type Separator = '\t' | ';' | ','
/** The cells of a line, up to the last one that says something. */
type Row = { line: number; text: string; separator: Separator; cells: string[] }

function cellsOf(text: string, separator: Separator): string[] {
  const cells = divide(text, separator)
  return cells.slice(0, cells.findLastIndex((cell) => cell !== '') + 1)
}

/** A spreadsheet copies its columns with tabs. A file of one has semicolons or commas. */
function rowOf(text: string, line: number): Row {
  const separator = (['\t', ';', ','] as const).find((each) => divide(text, each).length > 1) ?? '\t'
  return { line, text, separator, cells: cellsOf(text, separator) }
}

const hasFigure = ({ cells }: Row) => /\d/.test(cells.slice(0, 3).join(' '))
const filledIn = (cells: readonly string[]) => cells.filter((cell) => cell !== '').length

/** So many lines can stand above the names of the columns. */
const MOST_TITLES = 5

/**
 * Finds the line with the names of the columns: words alone, with an amount somewhere below, and above it nothing or
 * lines that are no more than a title. A place can be first too, and its amount missing.
 */
function headingIn(rows: readonly Row[]): number {
  return rows
    .slice(0, MOST_TITLES + 1)
    .findLastIndex(
      (row, index) =>
        !hasFigure(row) &&
        !row.cells.slice(0, 2).some(isCountry) &&
        (index === 0 || filledIn(row.cells) > 1) &&
        rows.slice(0, index).every(({ text }) => filledIn(cellsOf(text, row.separator)) === 1) &&
        rows.slice(index + 1).some(hasFigure),
    )
}

const shown = ({ line, cells }: Row): LeftOut => ({ line, text: cells.filter((cell) => cell !== '').join(', ') })

// ---------------------------------------------------------------------------------------------------------------------
// Amounts
// ---------------------------------------------------------------------------------------------------------------------

/** An amount without the currency of the company beside it, and without the dash in place of its decimals. */
function figuresOf(text: string, currency: string): string {
  const [before, after] = [/^\D+/.exec(text)?.[0] ?? '', /[^\d\s.,'’–—-][^\d]*$/.exec(text)?.[0] ?? '']
  const isMoney = [before, after].every((mark) => mark === '' || isMarkOf(currency, mark.trim()))
  if (!isMoney) return text
  return text
    .slice(before.length, text.length - after.length)
    .trim()
    .replace(/[.,][-–—]{1,2}$/, '')
}

/**
 * Whether what commas divide can only be one amount: `1,250`, `1,250.00` and `190,50` can. `120,180` can be two, such as
 * the lowest and the highest.
 */
const isOneAmount = (figures: string) =>
  !figures.includes(',') || /^(?:\d{1,2}(?:,\d{3})+(?:\.\d+)?|\d[\d.'’]*,\d{2})$/.test(figures)

/** How a column is called that holds the currency, and never the decimals of the amount before it. */
const CURRENCY_NAMES = /^(?:currency|ccy|währung|devise|monnaie|valuta|moneta|divisa)$/i

type Cell = { column: number; text: string }
type Read = { typed: string; isDivided: boolean; foreign: string | null; hasOwn: boolean; unread: Cell[] }

/** What the whole list says of its columns. */
type Columns = {
  heading: Row | undefined
  /** Those that have words in some line. */
  worded: ReadonlySet<number>
}

/** Finds the amount among the cells after the country, and the currency that stands in a cell of its own. */
function amountAmong(row: Row, { heading, worded }: Columns, currency: string): Read {
  const cells = row.cells.slice(2).map((text, index): Cell => ({ column: index + 2, text }))
  const isCurrency = ({ text }: Cell) => isMarkOf(currency, text) || isForeign(text, currency)
  const rest = cells.filter((cell) => !isCurrency(cell))
  const foreign = cells.find(({ text }) => isForeign(text, currency))?.text ?? null
  const read = { foreign, hasOwn: cells.some(({ text }) => isMarkOf(currency, text)) }
  const [first, second, ...more] = rest
  const alone = {
    ...{ ...read, typed: first?.text ?? '', isDivided: false },
    unread: rest.slice(1).filter(({ text }) => text !== ''),
  }
  if (row.separator !== ',' || second === undefined) return alone

  // A comma can also stand in an amount, so nothing that comes after one is left out without a word.
  const columns = heading?.cells.length ?? 0
  const typed = rest.map(({ text }) => text).join(',')
  const isOne = isOneAmount(figuresOf(typed, currency))
  if (columns <= 3) return { ...read, typed, isDivided: !isOne, unread: [] }
  // The names say that there are other columns, so that one cell is the amount, as long as no line has too many of them.
  // Figures where others have words, or a currency, are more likely the decimals of an amount.
  const isOdd = CURRENCY_NAMES.test(heading?.cells[second.column] ?? '') || worded.has(second.column)
  const isCut = more.length === 0 && isOne && isOdd
  return row.cells.length > columns || isCut ? { ...read, typed, isDivided: true, unread: [] } : alone
}

/** Reads an amount with or without the currency of the company beside it. One of another currency is no amount here. */
function readAmount(text: string, { currency, country }: Money, marks: Marks): number | TwoAmounts | null {
  const read = parseAmount(text, currency, { country })
  if (!isTwoAmounts(read)) return isAmount(read) ? read : null
  const meant = marks[markIn(text)]
  return meant === undefined ? read : read[meant]
}

/** What makes an amount mean two: the letter behind it, as in `12k`, or else its only mark. */
export function markIn(text: string): Mark {
  const letter = /\d\s*(k|l)\.?$/i.exec(text.trim())?.[1]?.toLowerCase()
  return letter === 'k' || letter === 'l' ? letter : /\d,\d/.test(text) ? ',' : '.'
}

/** Reads the lines that say something. */
export function readPasted(text: string, money: Money, marks: Marks = {}): Pasted {
  const { currency } = money
  const all = text
    .split(/\r?\n/)
    .map((row, index) => rowOf(row, index + 1))
    .filter(({ cells }) => cells.length > 0)
  const at = headingIn(all)
  const heading = all[at]
  const rows = all.slice(at + 1)
  // `Amount (EUR)` says it for every line that names no currency itself.
  const named = marksIn(heading?.cells[2] ?? '').at(-1) ?? ''
  const ofColumn = isForeign(named, currency) ? named : null

  const worded = new Set(
    rows.flatMap(({ cells }) => cells.flatMap((cell, column) => (/^\D+$/.test(cell) ? [column] : []))),
  )

  const unread: Cell[][] = []
  const lines = rows.map((row): PastedLine => {
    const [city = '', country = ''] = row.cells
    const { typed, isDivided, unread: left, ...read } = amountAmong(row, { heading, worded }, currency)
    if (left.length > 0) unread.push(left)
    const marksBeside = marksIn(typed)
    const isOwn = read.hasOwn || marksBeside.some((mark) => isMarkOf(currency, mark))
    const beside = marksBeside.find((mark) => isForeign(mark, currency))
    const foreign = typed === '' ? null : (read.foreign ?? beside ?? (isOwn ? null : ofColumn))
    const amount = isDivided || foreign !== null ? null : readAmount(typed, money, marks)
    return {
      ...{ line: row.line, city, country, typed, isDivided, foreign },
      ...(isTwoAmounts(amount) ? { amount: null, between: amount } : { amount, between: null }),
    }
  })
  return {
    titles: all.slice(0, Math.max(at, 0)).map(shown),
    names: heading ? shown(heading) : null,
    lines,
    unread: unreadIn(unread, heading),
  }
}

function unreadIn(rows: readonly Cell[][], heading: Row | undefined): Unread | null {
  const first = rows[0]?.[0]
  if (first === undefined) return null
  const columns = [...new Set(rows.flat().map(({ column }) => column))].sort((one, other) => one - other)
  const names = columns.map((column) => heading?.cells[column] ?? '')
  return { columns: names.includes('') ? [] : names, count: rows.length, text: first.text }
}

/** An amount as it is written into a line, so that it can only be read as what it is. */
export function written(
  amount: number,
  { currency, country }: Money,
  { locale, foreign }: { locale: RegionalLocale; foreign: string | null },
): string {
  const text = typedAmount(amount, currency, locale)
  const isClear = parseAmount(text, currency, { country }) === amount
  // No group of thousands begins with a zero.
  const figures = isClear ? text : `0${plainAmount(amount, currency)}`
  // The name of the column says another currency.
  return foreign === null ? figures : `${currency} ${figures}`
}

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase()
let countries: ReadonlySet<string> | undefined

/** Whether a text is a country, by its code or its name in one of the four languages. The server knows more names. */
function isCountry(text: string): boolean {
  countries ??= new Set(
    (['en-GB', 'fr-FR', 'de-DE', 'it-IT'] as const)
      .flatMap((locale) => countriesIn(locale))
      .flatMap(({ code, name }) => [plain(code), plain(name)]),
  )
  return countries.has(plain(text))
}

/** The same text with other words in one of its lines. */
export function corrected(text: string, of: PastedLine, part: { country?: string; typed?: string }): string {
  const rows = text.split(/\r?\n/)
  rows[of.line - 1] = [of.city, part.country ?? of.country, part.typed ?? of.typed].join('\t')
  return rows.join('\n')
}
