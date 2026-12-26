import { type Currency, isCountryCode } from '@reimbear/core'
import { accountProblem } from './account.ts'
import {
  checkBatch,
  decimalAmount,
  type FileRules,
  isBlank,
  type Party,
  type Payment,
  type PaymentBatch,
  referenceOf,
} from './batch.ts'
import { bankNumber, isSwissIban } from './iban.ts'
import { basicLatinText, swissText } from './text.ts'

/** The banks have no common file for the currency. `buildPaymentList` writes these batches. */
export class UnsupportedCurrency extends Error {
  readonly currency: Currency

  constructor(currency: Currency) {
    super(`There is no credit transfer file for ${currency}`)
    this.name = 'UnsupportedCurrency'
    this.currency = currency
  }
}

/** Where the standards for euros and for francs differ. */
type Standard = {
  text: (text: string, length: number) => string
  nameLength: number
  highestAmount: number
  mostPayments: number
  /** The elements that say which kind of transfer this is, and who pays its charges. */
  paymentType: Element[]
  charges: Element[]
  paymentIds: (reference: string) => Element[]
}

/**
 * SEPA credit transfer. Customer-to-PSP Implementation Guidelines EPC132-08, 2025 version 1.0, chapter 2.1.1:
 * https://www.europeanpaymentscouncil.eu/sites/default/files/kb/file/2025-10/EPC132-08%20SCT%20C2PSP%20IG%202025%20V1.0.pdf
 */
const SEPA: Standard = {
  text: basicLatinText,
  nameLength: 70,
  highestAmount: 999_999_999_99,
  // No common limit is known. Each bank can have its own.
  mostPayments: Number.POSITIVE_INFINITY,
  paymentType: [['PmtTpInf', [['SvcLvl', [['Cd', 'SEPA']]]]]],
  charges: [['ChrgBr', 'SLEV']],
  paymentIds: (reference) => [['EndToEndId', reference]],
}

/**
 * Domestic payment in francs, payment type "D". Swiss Payment Standards 2026, Implementation Guidelines for Customer
 * Credit Transfer Initiation, version 2.3, valid from 14 November 2026, chapters 3 and 4:
 * https://www.six-group.com/dam/download/banking-services/standardization/sps/ig-credit-transfer-sps-2026-en.pdf
 */
const SWISS: Standard = {
  text: swissText,
  nameLength: 140,
  highestAmount: 9_999_999_999_99,
  // Chapter 4.1, at `NbOfTxs`: the banks reject a larger message.
  mostPayments: 99_999,
  paymentType: [],
  charges: [],
  paymentIds: (reference) => [
    ['InstrId', reference],
    ['EndToEndId', reference],
  ],
}

const STANDARDS: Partial<Record<Currency, Standard>> = { EUR: SEPA, CHF: SWISS }

/**
 * Writes the file that asks a bank to pay a batch: a Customer Credit Transfer Initiation, `pain.001.001.09`. The same
 * batch always gives the same file. Throws `UnsupportedCurrency` or `InvalidBatch`.
 */
export function buildPain001(batch: PaymentBatch): string {
  const standard = STANDARDS[batch.currency]
  if (!standard) throw new UnsupportedCurrency(batch.currency)
  checkBatch(batch, rulesOf(standard, batch.currency))

  const reference = referenceOf(batch.id)
  const totals: Element[] = [
    ['NbOfTxs', String(batch.payments.length)],
    [
      'CtrlSum',
      decimalAmount(
        batch.payments.reduce((sum, { amount }) => sum + BigInt(amount), 0n),
        batch.currency,
      ),
    ],
  ]
  const message: Element = [
    'CstmrCdtTrfInitn',
    [
      [
        'GrpHdr',
        [
          ['MsgId', reference],
          ['CreDtTm', `${batch.createdAt.toISOString().slice(0, 19)}Z`],
          ...totals,
          ['InitgPty', [['Nm', standard.text(batch.debtor.name, standard.nameLength)]]],
        ],
      ],
      [
        'PmtInf',
        [
          ['PmtInfId', reference],
          ['PmtMtd', 'TRF'],
          ...totals,
          ...standard.paymentType,
          ['ReqdExctnDt', [['Dt', batch.executeOn]]],
          ['Dbtr', party(batch.debtor, standard)],
          ['DbtrAcct', account(batch.debtor.iban)],
          ['DbtrAgt', [['FinInstnId', debtorBank(batch.debtor.iban)]]],
          ...standard.charges,
          ...batch.payments.map((payment) => transfer(payment, batch.currency, standard)),
        ],
      ],
    ],
  ]
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09">\n' +
    `${write(message, '  ')}</Document>\n`
  )
}

function rulesOf({ text, highestAmount, mostPayments }: Standard, currency: Currency): FileRules {
  const isTooLong = (value: string) => text(value, Number.POSITIVE_INFINITY).length > 16
  return {
    highestAmount,
    mostPayments,
    text,
    partyProblems: ({ iban, address }) => [
      ...(accountProblem(iban, currency)?.startsWith('outside-') ? (['iban-outside-scheme'] as const) : []),
      ...(isBlank(address.town, { text }) ? (['town-missing'] as const) : []),
      ...(isCountryCode(address.country) ? [] : (['invalid-country'] as const)),
      // A name can be cut, but half a post code or half a number is a wrong one.
      ...(isTooLong(address.postCode) ? (['post-code-too-long'] as const) : []),
      ...(isTooLong(address.buildingNumber ?? '') ? (['building-number-too-long'] as const) : []),
    ],
  }
}

function transfer({ id, creditor, amount, text }: Payment, currency: Currency, standard: Standard): Element {
  return [
    'CdtTrfTxInf',
    [
      ['PmtId', standard.paymentIds(referenceOf(id))],
      ['Amt', [['InstdAmt', decimalAmount(amount, currency), { Ccy: currency }]]],
      ['Cdtr', party(creditor, standard)],
      ['CdtrAcct', account(creditor.iban)],
      ...(isBlank(text, standard) ? [] : [['RmtInf', [['Ustrd', standard.text(text, 140)]]] satisfies Element]),
    ],
  ]
}

/** A name and a structured address. Neither standard allows an element without a content. */
function party({ name, address }: Party, { text, nameLength }: Standard): Element[] {
  const lines: [string, string][] = [
    ['StrtNm', text(address.street ?? '', 70)],
    ['BldgNb', text(address.buildingNumber ?? '', 16)],
    ['PstCd', text(address.postCode, 16)],
    ['TwnNm', text(address.town, 35)],
    ['Ctry', address.country],
  ]
  return [
    ['Nm', text(name, nameLength)],
    ['PstlAdr', lines.filter(([, value]) => value !== '')],
  ]
}

function account(iban: string): Element[] {
  return [['Id', [['IBAN', iban]]]]
}

/**
 * The bank of the debtor, which we know by its IBAN only. The Swiss banks ask for their number, in euros too. The
 * guidelines of the EPC provide `NOTPROVIDED` for a missing BIC.
 */
function debtorBank(iban: string): Element[] {
  if (!isSwissIban(iban)) return [['Othr', [['Id', 'NOTPROVIDED']]]]
  return [
    [
      'ClrSysMmbId',
      [
        ['ClrSysId', [['Cd', 'CHBCC']]],
        ['MmbId', String(bankNumber(iban))],
      ],
    ],
  ]
}

/** An XML element: its name, its text or its children, and its attributes. */
type Element = [name: string, content: string | Element[], attributes?: Record<string, string>]

/** The only place that writes markup, so that no text reaches the file without `escapeText`. */
function write([name, content, attributes = {}]: Element, indent: string): string {
  const start = Object.entries(attributes).reduce((tag, [key, value]) => `${tag} ${key}="${escapeText(value)}"`, name)
  const inside =
    typeof content === 'string'
      ? escapeText(content)
      : `\n${content.map((child) => write(child, `${indent}  `)).join('')}${indent}`
  return `${indent}<${start}>${inside}</${name}>\n`
}

function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
