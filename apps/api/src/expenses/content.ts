import { isDeepStrictEqual } from 'node:util'
import {
  type ExpenseFacts,
  isAnyCountry,
  isCurrencyCode,
  keepsTaxesAsPrinted,
  latestDay,
  minorDigits,
  NO_FACTS,
  vatOf,
} from '@reimbear/core'
import { and, eq, isNull } from 'drizzle-orm'
import type { Tx } from '../db/client.ts'
import { category, type ExpenseRow, type expense, project, receipt } from '../db/expense-schema.ts'
import { ApiError } from '../errors.ts'
import { nameWithin, noteOf } from '../mileage/texts.ts'
import type { AccountingSettings, FullExpense } from '../reports/shapes.ts'
import { merchantSha256 } from './duplicates.ts'
import { type FactsInput, factsWith } from './facts.ts'
import { type Converted, convertPaid, type OwnRate } from './money.ts'
import { readingsOf } from './view.ts'

export type Line = { vatRate: number; gross: number; vat: number }
export type Tax = { label: string; rate: number | null; amount: number }

/** The parts of an expense that its owner can send. Null removes one, and one that is left out stays as it was. */
export type ExpenseInput = FactsInput & {
  spentOn?: string | null
  merchant?: string | null
  merchantLatin?: string | null
  note?: string | null
  categoryId?: string | null
  projectId?: string | null
  country?: string | null
  currency?: string | null
  amount?: number | null
  tip?: number | null
  /** What the card was charged, in the currency of the company. */
  chargedAmount?: number | null
  /** What one unit of the currency was worth in that of the company. */
  typedRate?: string | null
  lines?: { vatRate: number; gross: number; vat?: number | null }[]
  taxes?: Tax[]
  attendees?: string[]
  receiptId?: string | null
  confirmedFields?: string[]
  reportId?: string | null
}

type Columns = Pick<
  ExpenseRow,
  | 'spentOn'
  | 'datePrinted'
  | 'merchant'
  | 'merchantLatin'
  | 'note'
  | 'categoryId'
  | 'projectId'
  | 'country'
  | 'currency'
  | 'amount'
  | 'currencyDigits'
  | 'tip'
  | 'companyAmount'
  | 'rate'
  | 'rateSource'
  | 'rateDay'
  | 'receiptId'
  | 'confirmedFields'
  | 'attendees'
  | keyof ExpenseFacts
>
/** `merchantSha256` is written with the merchant, and never read. */
type WrittenColumns = Columns & Partial<Pick<typeof expense.$inferInsert, 'merchantSha256'>>

/**
 * What went without being asked for. A change of country takes away lines with their VAT, or the taxes of another
 * country. A new amount or currency takes away what the card was charged, or the typed rate.
 */
export type Dropped = { lines: Line[]; taxes: Tax[]; chargedAmount: number | null; typedRate: string | null }
export type Content = { columns: WrittenColumns; lines: Line[]; taxes: Tax[]; dropped: Dropped | null }

const MERCHANT_LENGTH = 200
const ATTENDEE_LENGTH = 100
const LABEL_LENGTH = 100
const DATE_PRINTED_LENGTH = 60

/** What a trip has in common with a purchase. The rest of it follows from the trip. */
const PARTS_OF_ANY: ReadonlySet<string> = new Set<keyof ExpenseInput>([
  'note',
  'categoryId',
  'projectId',
  'attendees',
  'reportId',
])

const EMPTY: Columns = {
  spentOn: null,
  datePrinted: null,
  merchant: null,
  merchantLatin: null,
  note: null,
  categoryId: null,
  projectId: null,
  country: null,
  currency: null,
  amount: null,
  currencyDigits: null,
  tip: null,
  companyAmount: null,
  rate: null,
  rateSource: null,
  rateDay: null,
  receiptId: null,
  confirmedFields: [],
  attendees: [],
  ...NO_FACTS,
}

/** What a purchase becomes with these parts, all of it checked. `stored` is null for a new one. */
export async function purchaseWith(
  tx: Tx,
  { settings, ownerId }: { settings: AccountingSettings; ownerId: string },
  input: ExpenseInput,
  stored: FullExpense | null,
): Promise<Content> {
  const before: Columns = stored?.row ?? EMPTY
  const common = await commonColumns(tx, settings.companyId, input, before)
  const receiptId = orKept(sameCase(input.receiptId), before.receiptId)
  if (receiptId !== null && receiptId !== before.receiptId) {
    await checkReceipt(tx, { companyId: settings.companyId, ownerId }, receiptId)
  }
  const paid = paidWith(input, before)
  if (stored) checkDecimals(settings, input, stored, paid)
  const { converted, droppedRate } = await convertedWith(tx, settings, input, before, paid)
  const columns: Columns = {
    ...common,
    ...paid,
    ...converted,
    ...factsWith(settings, input, before),
    currencyDigits: paid.amount === null || paid.currency === null ? null : minorDigits(paid.currency),
    merchant: name(input.merchant, before.merchant),
    merchantLatin: name(input.merchantLatin, before.merchantLatin),
    receiptId,
    datePrinted: await datePrintedOn(tx, settings.companyId, receiptId),
    confirmedFields: input.confirmedFields ?? before.confirmedFields,
  }
  const { lines, taxes, droppedLines, droppedTaxes } = splitWith(settings, input, stored, columns)
  const written = { ...columns, merchantSha256: merchantSha256(columns.merchant) }
  return { columns: written, lines, taxes, dropped: droppedOf(droppedLines, droppedTaxes, droppedRate) }
}

/** The same for a trip. What its route calculates is refused here: its day, its amount and all that comes from them. */
export async function tripWith(tx: Tx, input: ExpenseInput, stored: FullExpense): Promise<Content> {
  if (!Object.keys(input).every((part) => PARTS_OF_ANY.has(part))) throw invalid()
  const { row, lines, taxes } = stored
  return {
    columns: { ...columnsOf(row), ...(await commonColumns(tx, row.companyId, input, row)) },
    lines,
    taxes,
    dropped: null,
  }
}

/** The columns that this file writes, without those of the workflow. */
function columnsOf(row: ExpenseRow): Columns {
  const keys = Object.keys(EMPTY) as (keyof Columns)[]
  return Object.fromEntries(keys.map((key) => [key, row[key]])) as Columns
}

async function commonColumns(tx: Tx, companyId: string, input: ExpenseInput, before: Columns) {
  const categoryId = orKept(sameCase(input.categoryId), before.categoryId)
  const projectId = orKept(sameCase(input.projectId), before.projectId)
  // What the expense had already may have been archived since.
  if (categoryId !== null && categoryId !== before.categoryId) await checkCategory(tx, companyId, categoryId)
  if (projectId !== null && projectId !== before.projectId) await checkProject(tx, companyId, projectId)
  return {
    categoryId,
    projectId,
    note: typeof input.note === 'string' ? noteOf(input.note) : orKept(input.note, before.note),
    attendees: input.attendees?.map((person) => nameWithin(person, ATTENDEE_LENGTH)) ?? before.attendees,
  }
}

type PaidColumns = Pick<Columns, 'spentOn' | 'country' | 'currency' | 'amount' | 'tip'>

function paidWith(input: ExpenseInput, before: Columns): PaidColumns {
  const paid = {
    spentOn: orKept(input.spentOn, before.spentOn),
    country: orKept(input.country, before.country),
    currency: orKept(input.currency, before.currency),
    amount: orKept(input.amount, before.amount),
    tip: orKept(input.tip, before.tip),
  }
  const { spentOn, country, currency, amount, tip } = paid
  if (country !== null && !isAnyCountry(country)) throw new ApiError(422, 'UNKNOWN_COUNTRY')
  if (currency !== null && !isCurrencyCode(currency)) throw new ApiError(422, 'UNKNOWN_CURRENCY')
  // A number without its currency is not an amount.
  if (amount !== null && currency === null) throw invalid()
  if (amount !== null && tip !== null && tip > amount) throw invalid()
  // Whoever spends can be where the next day has begun already.
  if (spentOn !== null && spentOn !== before.spentOn && spentOn > latestDay(new Date())) {
    throw new ApiError(422, 'DATE_IN_FUTURE')
  }
  return paid
}

/**
 * Refuses a currency with other decimals while a number of the one before would stay: EUR 100.00 is stored as 10,000,
 * which would become JPY 10,000. The same goes for a currency that is taken away.
 */
function checkDecimals(
  settings: AccountingSettings,
  input: ExpenseInput,
  { row, lines, taxes }: FullExpense,
  { country, currency }: PaidColumns,
): void {
  if (row.currency === null || currency === row.currency) return
  if (currency !== null && minorDigits(currency) === minorDigits(row.currency)) return
  // The line of a purchase whose taxes are as printed is written by the server, and what goes with the country does not
  // stay.
  const isByRate = [row.country, country].every((one) => !keepsTaxesAsPrinted(one, settings)) && taxes.length === 0
  const keepsLines = lines.length > 0 && isByRate
  const keepsTaxes = taxes.length > 0 && (country === null || keepsTaxesAsPrinted(country, settings))
  if (
    (input.amount === undefined && row.amount !== null) ||
    (input.tip === undefined && row.tip !== null) ||
    (input.lines === undefined && keepsLines) ||
    (input.taxes === undefined && keepsTaxes)
  ) {
    throw invalid()
  }
}

/**
 * The amount in the currency of the company. It stays as it was fixed while the day, the amount, the currency and what
 * the person says of the rate stay the same. One that could not be calculated is tried again.
 *
 * What the person said of the rate stays when the day changes. It was about one amount in one currency: it goes when
 * one of them is replaced, and stays when one that was missing is added.
 */
async function convertedWith(
  tx: Tx,
  settings: AccountingSettings,
  input: ExpenseInput,
  before: Columns,
  paid: PaidColumns,
): Promise<{ converted: Converted; droppedRate: OwnRate | null }> {
  const sent = ownRateIn(input)
  if (sent && paid.currency === settings.currency) throw invalid()
  const said = ownRateOf(before)
  const left = sent ? null : withoutRemoved(said, input)
  const goes =
    paid.currency === settings.currency ||
    (['amount', 'currency'] as const).some((part) => before[part] !== null && before[part] !== paid[part])
  const own = sent ?? (goes ? null : left)
  const droppedRate = goes ? left : null

  const isSame = (['spentOn', 'amount', 'currency'] as const).every((part) => paid[part] === before[part])
  const { companyAmount, rate, rateSource, rateDay } = before
  if (isSame && isDeepStrictEqual(own, said) && companyAmount !== null) {
    return { converted: { companyAmount, rate, rateSource, rateDay }, droppedRate }
  }
  const { spentOn: day, amount, currency } = paid
  const converted = await convertPaid(tx, { day, amount, currency, companyCurrency: settings.currency }, own)
  return { converted, droppedRate }
}

function ownRateIn({ chargedAmount = null, typedRate = null }: ExpenseInput): OwnRate | null {
  if (chargedAmount !== null && typedRate !== null) throw invalid()
  if (chargedAmount !== null) return { charged: chargedAmount }
  return typedRate === null ? null : { typed: typedRate }
}

/** What the person said before of the rate. */
function ownRateOf({ rateSource, companyAmount, rate }: Columns): OwnRate | null {
  if (rateSource === 'card' && companyAmount !== null) return { charged: companyAmount }
  return rateSource === 'typed' && rate !== null ? { typed: rate } : null
}

/** Null removes the amount charged or the typed rate, each by its own name. */
function withoutRemoved(said: OwnRate | null, { chargedAmount, typedRate }: ExpenseInput): OwnRate | null {
  if (said === null) return null
  return ('charged' in said ? chargedAmount : typedRate) === null ? null : said
}

/**
 * The lines and the taxes. At home, the person gives the lines. In another country they give the taxes, and the server
 * writes the one line of the cost. So it does at home for a company that keeps its taxes as printed. While the country is
 * not known, either can be given.
 *
 * An expense that was written down as printed before the company had rates has taxes at home. Its one line is not what
 * anyone chose, so it goes with them.
 */
function splitWith(
  settings: AccountingSettings,
  input: ExpenseInput,
  stored: FullExpense | null,
  { country, amount }: Columns,
): { lines: Line[]; taxes: Tax[]; droppedLines: Line[]; droppedTaxes: Tax[] } {
  const taxesBefore = (stored?.taxes ?? []).map(taxOf)
  const wasPrinted = taxesBefore.length > 0 || keepsTaxesAsPrinted(stored?.row.country ?? null, settings)
  const linesBefore = wasPrinted ? [] : (stored?.lines ?? []).map(lineOf)
  const lines = input.lines?.map(lineWithVat) ?? linesBefore
  const taxes = input.taxes?.map((tax) => ({ ...tax, label: nameWithin(tax.label, LABEL_LENGTH) })) ?? taxesBefore

  if (keepsTaxesAsPrinted(country, settings)) {
    if (input.lines?.length) throw new ApiError(422, 'TAXES_IN_WRONG_PLACE')
    checkTaxes(taxes, amount)
    const cost = amount === null ? [] : [{ vatRate: 0, gross: amount, vat: 0 }]
    return { lines: cost, taxes, droppedLines: lines, droppedTaxes: [] }
  }
  if (country === null) {
    if (lines.length > 0 && taxes.length > 0) throw new ApiError(422, 'TAXES_IN_WRONG_PLACE')
    checkTaxes(taxes, amount)
    checkLines(lines, amount)
    return { lines, taxes, droppedLines: [], droppedTaxes: [] }
  }
  if (input.taxes?.length) throw new ApiError(422, 'TAXES_IN_WRONG_PLACE')
  checkLines(lines, amount)
  return { lines, taxes: [], droppedLines: [], droppedTaxes: taxes }
}

function droppedOf(lines: Line[], taxes: Tax[], rate: OwnRate | null): Dropped | null {
  if (lines.length + taxes.length === 0 && rate === null) return null
  return {
    lines,
    taxes,
    chargedAmount: rate && 'charged' in rate ? rate.charged : null,
    typedRate: rate && 'typed' in rate ? rate.typed : null,
  }
}

function checkLines(lines: readonly Line[], amount: number | null): void {
  if (lines.length === 0 || amount === null) return
  if (sumOf(lines.map(({ gross }) => gross)) !== amount) throw new ApiError(422, 'LINES_DO_NOT_ADD_UP')
}

function checkTaxes(taxes: readonly Tax[], amount: number | null): void {
  if (amount !== null && sumOf(taxes.map((tax) => tax.amount)) > amount) throw new ApiError(422, 'TAXES_TOO_HIGH')
}

function lineWithVat({ vatRate, gross, vat }: { vatRate: number; gross: number; vat?: number | null }): Line {
  if (typeof vat === 'number' && vat > gross) throw invalid()
  return { vatRate, gross, vat: vat ?? vatOf(gross, vatRate).vat }
}

export const lineOf = ({ vatRate, gross, vat }: Line): Line => ({ vatRate, gross, vat })
export const taxOf = ({ label, rate, amount }: Tax): Tax => ({ label, rate, amount })

/** The date as the receipt prints it, for the person to compare. Only a reading knows it. */
async function datePrintedOn(tx: Tx, companyId: string, receiptId: string | null): Promise<string | null> {
  if (receiptId === null) return null
  const printed = (await readingsOf(tx, companyId, [receiptId])).get(receiptId)?.datePrinted ?? null
  return printed === null || [...printed].length > DATE_PRINTED_LENGTH ? null : printed
}

async function checkCategory(tx: Tx, companyId: string, id: string): Promise<void> {
  const offered = await tx.$count(
    category,
    and(eq(category.companyId, companyId), eq(category.id, id), isNull(category.archivedAt)),
  )
  if (offered === 0) throw new ApiError(422, 'UNKNOWN_CATEGORY')
}

async function checkProject(tx: Tx, companyId: string, id: string): Promise<void> {
  const offered = await tx.$count(
    project,
    and(eq(project.companyId, companyId), eq(project.id, id), isNull(project.archivedAt)),
  )
  if (offered === 0) throw new ApiError(422, 'UNKNOWN_PROJECT')
}

/** The lock keeps the receipt from being deleted before the expense that names it is written. */
async function checkReceipt(
  tx: Tx,
  { companyId, ownerId }: { companyId: string; ownerId: string },
  id: string,
): Promise<void> {
  const [found] = await tx
    .select({ id: receipt.id })
    .from(receipt)
    .where(and(eq(receipt.companyId, companyId), eq(receipt.id, id), eq(receipt.ownerId, ownerId)))
    .for('key share')
  if (!found) throw new ApiError(422, 'UNKNOWN_RECEIPT')
}

function name(sent: string | null | undefined, before: string | null): string | null {
  return typeof sent === 'string' ? nameWithin(sent, MERCHANT_LENGTH) : orKept(sent, before)
}

function orKept<T>(sent: T | undefined, before: T): T {
  return sent === undefined ? before : sent
}

/** Ids come from the client in capitals too, and the database gives them back in small letters. */
export function sameCase<T extends string | null | undefined>(id: T): T {
  return (typeof id === 'string' ? id.toLowerCase() : id) as T
}

function sumOf(amounts: readonly number[]): number {
  return amounts.reduce((sum, amount) => sum + amount, 0)
}

function invalid(): ApiError {
  return new ApiError(400, 'INVALID_REQUEST')
}
