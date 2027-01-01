import { isCountry, spreadsheetText } from '@reimbear/core'
import { checkBatch, decimalAmount, type FileRules, type ListBatch, type Party, referenceOf } from './batch.ts'
import { ibanCountry } from './iban.ts'
import { type AccountNumbers, type AccountType, type BankCodeKind, bankCodeOf, FILE_CURRENCIES } from './national.ts'
import { swissText } from './text.ts'

// The list keeps every character, so the widest of our conversions tells whether a name can be seen at all.
const RULES: FileRules<AccountNumbers> = {
  highestAmount: Number.MAX_SAFE_INTEGER,
  mostPayments: Number.POSITIVE_INFINITY,
  text: swissText,
  partyProblems: () => [],
}

/** In English, as the other words of the list. */
const KINDS: Record<BankCodeKind, string> = {
  'routing-number': 'Routing number',
  'institution-transit': 'Institution and transit number',
  'sort-code': 'Sort code',
  bsb: 'BSB',
  ifsc: 'IFSC',
  'bank-branch': 'Bank and branch code',
  'bank-code': 'Bank code',
}

const TYPES: Record<AccountType, string> = {
  checking: 'Checking',
  savings: 'Savings',
  ordinary: 'Ordinary (futsu)',
  current: 'Current (cheque)',
  transmission: 'Transmission',
  other: 'Other',
}

const COLUMNS = ['Name', 'IBAN', 'Amount', 'Currency', 'Text', 'End-to-end ID']

/** The columns that follow when more than an IBAN is needed to pay somebody in the list. */
const MORE_COLUMNS = [
  ...['Kind of number', 'Account number', 'Kind of account', 'Kind of bank code', 'Bank code', 'Branch code', 'Bank'],
  ...['Country of the bank', 'Street', 'Building number', 'Postcode', 'Town', 'Country of the address'],
]

const countryOf = ({ iban, national }: AccountNumbers): string => national?.country ?? ibanCountry(iban ?? '')

/**
 * Whether somebody in a list is paid by more than an IBAN: by the numbers of their country, or abroad, where a bank
 * asks for the address too. Where the countries with rules pay in a currency without a file, a list with IBANs alone
 * keeps the columns that it always had.
 */
function needsMore({ currency, debtor, payments }: ListBatch): boolean {
  const from = countryOf(debtor)
  const canBeAbroad = FILE_CURRENCIES.includes(currency) || !isCountry(from)
  return payments.some(
    ({ creditor }) => creditor.national !== undefined || (canBeAbroad && countryOf(creditor) !== from),
  )
}

/** Whether a list has numbers with an apostrophe in front, which whoever types them has to leave out. */
export function hasApostrophes(batch: ListBatch): boolean {
  const hasNumber = ({ creditor }: ListBatch['payments'][number]) =>
    creditor.national !== undefined || partsOf(creditor).some(startsWithDigit)
  return needsMore(batch) && batch.payments.some(hasNumber)
}

/**
 * Writes a batch as a list for a spreadsheet, for the accounts that no credit transfer file pays. It is a CSV file as
 * RFC 4180 describes it (https://www.rfc-editor.org/rfc/rfc4180), with commas and with points in the amounts. It is to
 * be typed from: no bank is known to import it. Throws `InvalidBatch`.
 */
export function buildPaymentList(batch: ListBatch): string {
  checkBatch(batch, RULES)
  const hasMore = needsMore(batch)
  const lines = batch.payments.map(({ id, creditor, amount, text }) => [
    creditor.name,
    creditor.iban ?? '',
    decimalAmount(amount, batch.currency),
    batch.currency,
    text,
    referenceOf(id),
    ...(hasMore ? [...numbersOf(creditor), ...addressOf(creditor)] : []),
  ])
  const table = [hasMore ? [...COLUMNS, ...MORE_COLUMNS] : COLUMNS, ...lines]
  // Without the byte order mark, Excel does not read the file as UTF-8.
  return `\ufeff${table.map((line) => `${line.map(cell).join(',')}\r\n`).join('')}`
}

function numbersOf({ national }: AccountNumbers): string[] {
  if (national === undefined) return ['IBAN', '', '', '', '', '', '', '']
  const { country, accountNumber, bankCode, branchCode, bankName, accountType } = national
  return [
    ...['Account number', asText(accountNumber), accountType === undefined ? '' : TYPES[accountType]],
    ...[KINDS[bankCodeOf(country).kind], asText(bankCode), asText(branchCode), bankName, country],
  ]
}

/** A house 12/2 would become a day too, and a postcode lose its zeros. */
const addressOf = (party: Party): string[] => [
  ...partsOf(party).map((part) => (startsWithDigit(part) ? asText(part) : part)),
  party.address.country,
]

function partsOf({ address: { street = '', buildingNumber = '', postCode, town } }: Party): string[] {
  return [street, buildingNumber, postCode, town]
}

const startsWithDigit = (part: string) => /^\d/.test(part)

/**
 * A number that is a name, as a spreadsheet keeps it. An apostrophe stops it from taking the zeros off the start, from
 * rounding more than fifteen digits, and from reading 12/2 as a day, 1.50 as an amount or 12E5 as a power of ten:
 * https://support.microsoft.com/en-us/office/stop-automatically-changing-numbers-to-dates-452bd2db-cc96-47d1-81e4-72cec11c4ed8
 */
const asText = (number: string) => (number === '' ? '' : `'${number}`)

/** A cell in quotes, which no spreadsheet runs as a formula. */
function cell(value: string): string {
  return `"${spreadsheetText(value).replaceAll('"', '""')}"`
}
