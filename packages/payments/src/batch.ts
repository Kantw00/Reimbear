import { minorDigits } from '@reimbear/core'
import { isIban, isQrIban } from './iban.ts'
import { type AccountNumbers, readNational } from './national.ts'

/** Somebody who pays or is paid. The country is the ISO 3166-1 code of any country. */
export type Party = {
  name: string
  address: {
    street?: string
    buildingNumber?: string
    /** Empty where the country has no post codes. */
    postCode: string
    town: string
    country: string
  }
}

/** Payments from one account, in one currency, on one day. Without more, each account of it has an IBAN. */
export type PaymentBatch<Account extends AccountNumbers = { iban: string }> = {
  /** Gives the file its references. Banks refuse a second file with the same id, so a corrected batch needs a new one. */
  id: string
  createdAt: Date
  /** The day the bank is asked to pay, as `YYYY-MM-DD`. */
  executeOn: string
  currency: string
  debtor: Party & Account
  payments: readonly {
    id: string
    creditor: Party & Account
    /** In the smallest unit of the currency. */
    amount: number
    /** The currency of the amount, where the caller knows it. It has to be the one of the batch. */
    currency?: string
    text: string
  }[]
}

/** What a list can pay: any account. */
export type ListBatch = PaymentBatch<AccountNumbers>

export type Payment = PaymentBatch['payments'][number]

type PartyProblem =
  | 'name-missing'
  | 'invalid-iban'
  | 'qr-iban'
  | 'iban-outside-scheme'
  | 'invalid-account'
  | 'town-missing'
  | 'invalid-country'
  | 'post-code-too-long'
  | 'building-number-too-long'

/** Every code that `InvalidBatch.problems` can hold. */
export type BatchProblemCode =
  | 'empty-batch'
  | 'too-many-payments'
  | 'invalid-batch-id'
  | 'invalid-creation-date'
  | 'invalid-execution-date'
  | 'invalid-payment-id'
  | 'duplicate-payment-id'
  | 'invalid-amount'
  | 'amount-too-high'
  | 'other-currency'
  | PartyProblem
  | `debtor-${PartyProblem}`

/** A problem of one payment, or of the batch itself where the payment is `null`. */
export type BatchProblem = { paymentId: string | null; code: BatchProblemCode }

/** The batch cannot become a file. All its problems are named, so that they can be corrected in one go. */
export class InvalidBatch extends Error {
  readonly problems: readonly BatchProblem[]

  constructor(problems: readonly BatchProblem[]) {
    super(`The batch cannot be paid: ${[...new Set(problems.map(({ code }) => code))].join(', ')}`)
    this.name = 'InvalidBatch'
    this.problems = problems
  }
}

/** What a kind of file asks for on top of the rules that all of them share. */
export type FileRules<Account extends AccountNumbers> = {
  highestAmount: number
  mostPayments: number
  /** Writes a text in the characters of the file, and cuts it to a length. */
  text: (text: string, length: number) => string
  partyProblems: (party: Party & Account) => PartyProblem[]
}

/** Throws `InvalidBatch` with every problem of a batch, or does nothing. */
export function checkBatch<Account extends AccountNumbers>(
  batch: PaymentBatch<Account>,
  rules: FileRules<Account>,
): void {
  const problems: BatchProblem[] = batchProblems(batch, rules).map((code) => ({ paymentId: null, code }))
  const seen = new Set<string>()
  for (const payment of batch.payments) {
    const reference = referenceOf(payment.id)
    if (!isReference(reference)) problems.push({ paymentId: payment.id, code: 'invalid-payment-id' })
    // Two ids that differ only in case are the same: a UUID can be written in both.
    const same = reference.toLowerCase()
    if (seen.has(same)) problems.push({ paymentId: payment.id, code: 'duplicate-payment-id' })
    seen.add(same)
    problems.push(...paymentProblems(payment, batch, rules).map((code) => ({ paymentId: payment.id, code })))
  }
  if (problems.length > 0) throw new InvalidBatch(problems)
}

function batchProblems<Account extends AccountNumbers>(
  batch: PaymentBatch<Account>,
  rules: FileRules<Account>,
): BatchProblemCode[] {
  const problems: BatchProblemCode[] = []
  if (batch.payments.length === 0) problems.push('empty-batch')
  if (batch.payments.length > rules.mostPayments) problems.push('too-many-payments')
  if (!isReference(referenceOf(batch.id))) problems.push('invalid-batch-id')
  if (Number.isNaN(batch.createdAt.getTime())) problems.push('invalid-creation-date')
  if (!isDate(batch.executeOn)) problems.push('invalid-execution-date')
  return [...problems, ...partyProblems(batch.debtor, rules).map((code) => `debtor-${code}` as const)]
}

function paymentProblems<Account extends AccountNumbers>(
  payment: PaymentBatch<Account>['payments'][number],
  batch: PaymentBatch<Account>,
  rules: FileRules<Account>,
): BatchProblemCode[] {
  const problems: BatchProblemCode[] = []
  if (!Number.isSafeInteger(payment.amount) || payment.amount <= 0) problems.push('invalid-amount')
  else if (payment.amount > rules.highestAmount) problems.push('amount-too-high')
  if (payment.currency !== undefined && payment.currency !== batch.currency) problems.push('other-currency')
  return [...problems, ...partyProblems(payment.creditor, rules)]
}

function partyProblems<Account extends AccountNumbers>(
  party: Party & Account,
  rules: FileRules<Account>,
): PartyProblem[] {
  const problems: PartyProblem[] = []
  const { iban, national } = party
  if (isBlank(party.name, rules)) problems.push('name-missing')
  if (national !== undefined)
    problems.push(...('problem' in readNational(national) ? ['invalid-account' as const] : []))
  else if (iban === undefined || !isIban(iban)) problems.push('invalid-iban')
  else if (isQrIban(iban)) problems.push('qr-iban')
  return [...problems, ...rules.partyProblems(party)]
}

/** Tells whether nothing of a text would be left in the file, such as spaces, or accents that its characters lack. */
export function isBlank(value: string, { text }: Pick<FileRules<never>, 'text'>): boolean {
  return text(value, 1) === ''
}

function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** The reference that stands for an id in a file. A UUID has 36 characters and a reference 35, so its hyphens go. */
export function referenceOf(id: string): string {
  return UUID.test(id) ? id.replaceAll('-', '') : id
}

/** The rules for references are the same in chapter 1.4 of EPC132-08 and chapter 3.2 of the Swiss Payment Standards. */
function isReference(value: string): boolean {
  return /^[A-Za-z0-9/?:().,'+ -]{1,35}$/.test(value) && !/^[ /]|[ /]$|\/\//.test(value)
}

/** An amount as a decimal text, with all the decimals of its currency. */
export function decimalAmount(amount: number | bigint, currency: string): string {
  const digits = minorDigits(currency)
  const text = String(amount).padStart(digits + 1, '0')
  return digits === 0 ? text : `${text.slice(0, -digits)}.${text.slice(-digits)}`
}
