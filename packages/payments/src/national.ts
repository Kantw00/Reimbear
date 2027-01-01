import { isAnyCountry, isCountry } from '@reimbear/core'
import { accountProblem } from './account.ts'
import { ibanLength } from './iban.ts'

/** An account by the numbers of its own country, for whoever has no IBAN. */
export type NationalAccount = {
  /** Where the bank is, which decides what the numbers are called and how long they are. */
  country: string
  accountNumber: string
  /** The code of the bank, or of the bank and its branch together. Empty where a country needs none. */
  bankCode: string
  /** The code of the branch, in the countries that write it apart from the one of the bank. */
  branchCode: string
  bankName: string
  /** What kind of account it is, in the countries whose banks ask for it. */
  accountType?: AccountType
}

/** In the words of the banks that ask for it. `ordinary` is the futsu account of Japan. */
export type AccountType = 'checking' | 'savings' | 'ordinary' | 'current' | 'transmission' | 'other'

/** How an account is named: by its IBAN, or by the numbers of its country. */
export type AccountNumbers = { iban: string; national?: never } | { national: NationalAccount; iban?: never }

export type AccountKind = 'iban' | 'national'

/** What people call the code of a bank. */
export type BankCodeKind =
  'routing-number' | 'institution-transit' | 'sort-code' | 'bsb' | 'ifsc' | 'bank-branch' | 'bank-code'

type Digits = { least: number; most: number }

/** What an account consists of in a country. */
export type BankCode = {
  kind: BankCodeKind
  isNeeded: boolean
  hasBranch: boolean
  /** How many characters each of them has. */
  bankLength: number | null
  branchLength: number | null
  account: Digits
}

type Rule = BankCode & { bank: RegExp; branch: RegExp; number: RegExp; isRight?: (bankCode: string) => boolean }

const digits = (length: number) => new RegExp(`^\\d{${length}}$`)

/** A code of the bank that says the branch too. */
const oneCode = (kind: BankCodeKind, bankLength: number, bank = digits(bankLength)) => ({
  ...{ kind, isNeeded: true, hasBranch: false, bankLength, branchLength: null },
  ...{ bank, branch: /^$/ },
})

const twoCodes = (kind: BankCodeKind, bankLength: number, branchLength: number) => ({
  ...{ kind, isNeeded: true, hasBranch: true, bankLength, branchLength },
  ...{ bank: digits(bankLength), branch: digits(branchLength) },
})

const digitsOf = (least: number, most: number) => ({
  account: { least, most },
  number: new RegExp(`^\\d{${least},${most}}$`),
})

/**
 * The countries whose numbers we know from a document. Nothing is checked that no document says, so a limit is the
 * longest number that the payments of the country can carry.
 */
const RULES: Partial<Record<string, Rule>> = {
  // ACH file details, entry detail record: https://achdevguide.nacha.org/ach-file-details . The account number can have
  // letters.
  US: {
    ...oneCode('routing-number', 9),
    ...{ account: { least: 1, most: 17 }, number: /^[A-Z0-9]{1,17}$/, isRight: isRoutingNumber },
  },
  // Standard 005, data elements 07 and 08: https://www.payments.ca/sites/default/files/standard005eng.pdf
  CA: { ...twoCodes('institution-transit', 3, 5), ...digitsOf(1, 12) },
  // "This must be a 6 numerics", "This must be eight numbers", in the guide of a bank for Bacs Standard 18:
  // https://www.hsbcnet.com/-/media/hsbcnet/client-transition/bacs-standard-18-mig-feb-2022.pdf
  GB: { ...oneCode('sort-code', 6), ...digitsOf(8, 8) },
  // The tax office: a BSB has six digits, an account number no more than nine.
  // https://www.ato.gov.au/Forms/Strata-title-body-corporate-tax-return-and-instructions-2018/?page=4
  AU: { ...oneCode('bsb', 6), ...digitsOf(1, 9) },
  // The Reserve Bank: four letters, a zero, and six characters of the branch. It says nothing of the
  // account number, so letters are taken too.
  // https://www.rbi.org.in/Scripts/FAQView.aspx?Id=60
  IN: {
    ...oneCode('ifsc', 11, /^[A-Z]{4}0[A-Z0-9]{6}$/),
    ...{ account: { least: 1, most: 34 }, number: /^[A-Z0-9]{1,34}$/ },
  },
  // The layout of the Japanese banks: https://web.bizstn.bk.mufg.jp/biz/help/pdf/zengin_soufuri_zengin.pdf
  JP: { ...twoCodes('bank-branch', 4, 3), ...digitsOf(7, 7) },
}

/** The lengths that ISO 20022 gives to an account that is no IBAN, and to the code of a bank. */
const LONGEST_NUMBER = 34
const LONGEST_CODE = 35
/** As long as a name can be in the files for the bank. */
const LONGEST_NAME = 70

/** Letters, digits and what people write between them, with at least one letter or digit. */
const AS_WRITTEN = /^(?=.*[A-Za-z0-9])[A-Za-z0-9](?:[A-Za-z0-9 ./-]*[A-Za-z0-9])?$/

const ELSEWHERE: Rule = {
  ...{ kind: 'bank-code', isNeeded: false, hasBranch: false, bankLength: null, branchLength: null },
  ...{ account: { least: 1, most: LONGEST_NUMBER }, bank: AS_WRITTEN, branch: /^$/, number: AS_WRITTEN },
}

/** The sum of the digits, each times 3, 7 or 1 in turn, is a multiple of ten in a routing number. */
function isRoutingNumber(code: string): boolean {
  const sum = Array.from(code, Number).reduce((total, digit, index) => total + digit * ([3, 7, 1][index % 3] ?? 0), 0)
  return sum > 0 && sum % 10 === 0
}

/**
 * The territories whose accounts have the IBAN of another country, as the registry says at France, Finland and the
 * United Kingdom: https://www.swift.com/resource/iban-registry-pdf
 */
const IBAN_OF = new Map<string, string>(
  [
    ['FR', 'BL GF GP MF MQ NC PF PM RE TF WF YT'],
    ['FI', 'AX'],
    ['GB', 'GG IM JE'],
  ].flatMap(([owner = '', territories = '']) => territories.split(' ').map((code) => [code, owner] as const)),
)

/** The small neighbours that share the banking system of a country that we have rules for. */
const LIKE_THEIR_NEIGHBOURS = new Set(['AD', 'LI', 'MC', 'SM', 'VA'])

/**
 * How an account in a country can be named. Most countries without IBANs have numbers of their own, and some have both.
 * Where we have rules, every account has an IBAN, which its check digits protect, so nothing else is taken.
 */
export function accountKindsOf(country: string): AccountKind[] {
  const owner = IBAN_OF.get(country) ?? country
  if (ibanLength(owner) === null) return ['national']
  return isCountry(owner) || LIKE_THEIR_NEIGHBOURS.has(owner) ? ['iban'] : ['iban', 'national']
}

/** Whoever has the sort code of the United Kingdom beside an IBAN of it. */
const ruleOf = (country: string): Rule => RULES[country] ?? RULES[IBAN_OF.get(country) ?? ''] ?? ELSEWHERE

/** What the code of a bank is in a country, and how long the numbers are. */
export function bankCodeOf(country: string): BankCode {
  const { kind, isNeeded, hasBranch, bankLength, branchLength, account } = ruleOf(country)
  return { kind, isNeeded, hasBranch, bankLength, branchLength, account }
}

/**
 * The countries whose banks ask for the kind of an account beside its numbers, and the kinds that they know.
 * - Japan, field 7 of the data record: https://web.bizstn.bk.mufg.jp/biz/help/pdf/zengin_soufuri_zengin.pdf
 * - The United States, lines 35b to 35d of Form 1040: https://www.irs.gov/pub/irs-pdf/f1040.pdf
 * - South Africa, field 8 of the Bankserv file, whose rarer kinds are `other` here:
 *   https://www.online.fnb.co.za/rhelp_0_15/OB_SA_Downloads/Downloads/Templates/Payment_Bankserv_File_Format.docx
 */
const ACCOUNT_TYPES: Partial<Record<string, readonly AccountType[]>> = {
  JP: ['ordinary', 'current', 'savings', 'other'],
  US: ['checking', 'savings'],
  ZA: ['current', 'savings', 'transmission', 'other'],
}

/** The kinds of account to choose from in a country. None where its banks do not ask, as far as we know. */
export const accountTypesOf = (country: string): readonly AccountType[] => ACCOUNT_TYPES[country] ?? []

/** The part of an account that is not right. */
export type NationalProblem = 'country' | 'bank-code' | 'branch-code' | 'account-number' | 'account-type' | 'bank-name'

/**
 * Reads an account as someone typed it, or names the first part that is not right. Where we know the numbers, the
 * spaces and hyphens between them are taken out. Elsewhere they stay, because they can mean something.
 */
export function readNational(typed: NationalAccount): { account: NationalAccount } | { problem: NationalProblem } {
  const [problem] = nationalProblems(typed)
  return problem === undefined ? { account: bare(typed) } : { problem }
}

/** Every part of an account that is not right, for a form that marks them all. */
export function nationalProblems(typed: NationalAccount): NationalProblem[] {
  const { country, accountNumber, bankCode, branchCode, bankName, accountType } = bare(typed)
  if (!isAnyCountry(country) || !accountKindsOf(country).includes('national')) return ['country']
  const rule = ruleOf(country)
  const isLeftOut = bankCode === '' && !rule.isNeeded
  const isCode = rule.bank.test(bankCode) && bankCode.length <= LONGEST_CODE && (rule.isRight?.(bankCode) ?? true)
  const problems: NationalProblem[] = []
  if (!isLeftOut && !isCode) problems.push('bank-code')
  if (!rule.branch.test(branchCode)) problems.push('branch-code')
  if (!rule.number.test(accountNumber) || accountNumber.length > LONGEST_NUMBER) problems.push('account-number')
  // Without it the account is still known, and whoever pays can ask.
  if (accountType !== undefined && !accountTypesOf(country).includes(accountType)) problems.push('account-type')
  if (bankName === '' || bankName.length > LONGEST_NAME) problems.push('bank-name')
  return problems
}

/** In capitals, letter by letter: a sign such as ß would turn into others, and is refused instead. */
const inCapitals = (text: string) => text.replace(/[a-z]/g, (letter) => letter.toUpperCase())

function bare({
  country,
  accountNumber,
  bankCode,
  branchCode,
  bankName,
  accountType,
}: NationalAccount): NationalAccount {
  const isKnown = ruleOf(country) !== ELSEWHERE
  const read = (text: string) => (isKnown ? inCapitals(text.replace(/[ -]/g, '')) : text.trim())
  return {
    country,
    accountNumber: read(accountNumber),
    bankCode: read(bankCode),
    branchCode: read(branchCode),
    bankName: bankName.trim(),
    ...(accountType !== undefined && { accountType }),
  }
}

/** The end of an account, which is all that others see: four characters, and at most half of a shorter number. */
export function accountEnd({ iban, national }: AccountNumbers): string {
  const number = (iban ?? national.accountNumber).replace(/[^A-Za-z0-9]/g, '')
  return number.slice(-Math.min(4, Math.max(1, Math.floor(number.length / 2))))
}

/** The currencies whose banks share a format for payments. */
export const FILE_CURRENCIES = ['CHF', 'EUR']

/**
 * Whether the banks of a company take our file, a pain.001. Outside the countries that we have rules for, a bank can
 * ask for another version or other fields, whatever the currency is, so the company gets a list.
 */
export function hasBankFile({ country, currency }: { country: string; currency: string }): boolean {
  return isCountry(country) && FILE_CURRENCIES.includes(currency)
}

/** Whether the file for the bank can pay an account. Any other one is paid from a list. */
export function isReached({ iban }: AccountNumbers, currency: string): boolean {
  return FILE_CURRENCIES.includes(currency) && iban !== undefined && accountProblem(iban, currency) === null
}
