import type { Currency } from '@reimbear/core'
import { expect, test } from 'vitest'
import { type AccountProblem, accountProblem, type BatchProblemCode, InvalidBatch } from '../src/index.ts'

// The accounts are the examples of the IBAN registry, https://www.swift.com/resource/iban-registry-pdf, and the QR-IBAN
// of the Swiss Payment Standards, chapter 5.1.
const SWISS = 'CH9300762011623852957'
const LIECHTENSTEIN = 'LI21088100002324013AA'
const GERMAN = 'DE89370400440532013000'
const TURKISH = 'TR330006100519786457841326'
const QR_IBAN = 'CH4431999123000889012'

test.each<[string, Currency, AccountProblem | null]>([
  [SWISS, 'CHF', null],
  [LIECHTENSTEIN, 'CHF', null],
  [GERMAN, 'CHF', 'outside-switzerland'],
  [TURKISH, 'CHF', 'outside-switzerland'],
  [GERMAN, 'EUR', null],
  // Switzerland and Liechtenstein are part of the SEPA.
  [SWISS, 'EUR', null],
  [LIECHTENSTEIN, 'EUR', null],
  [TURKISH, 'EUR', 'outside-sepa'],
  [QR_IBAN, 'CHF', 'qr-iban'],
  [QR_IBAN, 'EUR', 'qr-iban'],
  // The other currencies have a list for the accountant, who sees the country of each account.
  [TURKISH, 'CZK', null],
  [QR_IBAN, 'CZK', 'qr-iban'],
  ['DE88370400440532013000', 'EUR', 'invalid'],
  ['DE89 3704 0044 0532 0130 00', 'EUR', 'invalid'],
  ['TR330006100519786457841327', 'CHF', 'invalid'],
  ['', 'SEK', 'invalid'],
])('the account %j in %s: %s', (iban, currency, problem) => {
  expect(accountProblem(iban, currency)).toBe(problem)
})

test('the codes of the problems of a batch are a type of their own', () => {
  const code: BatchProblemCode = 'debtor-qr-iban'
  const codes: BatchProblemCode[] = new InvalidBatch([{ paymentId: null, code }]).problems.map((each) => each.code)
  expect(codes).toEqual(['debtor-qr-iban'])
  // @ts-expect-error: a word that is not a code is refused when the types are checked.
  const wrong: BatchProblemCode = 'something-else'
  expect(codes).not.toContain(wrong)
})
