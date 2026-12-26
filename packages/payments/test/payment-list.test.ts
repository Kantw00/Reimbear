import { expect, test } from 'vitest'
import { buildPaymentList, type PaymentBatch } from '../src/index.ts'
import { euroBatch, payment } from './fixtures.ts'

const batch: PaymentBatch = { ...euroBatch, currency: 'CZK' }
const HEADER = '\ufeff"Name","IBAN","Amount","Currency","Text","End-to-end ID"\r\n'

const listOf = (changes: { name?: string; text?: string }) => {
  const { name = 'Jana Nováková', text = 'Cesta' } = changes
  const creditor = { ...payment(batch).creditor, name, iban: 'CZ6508000000192000145399' }
  return buildPaymentList({ ...batch, payments: [payment(batch, { id: 'P1', creditor, text })] })
}

test('has a byte order mark, a header and one line for each payment', () => {
  const second = payment(batch, { id: 'second', amount: 5 })
  expect(buildPaymentList({ ...batch, payments: [payment(batch), second] })).toBe(
    `${HEADER}"Zoë Müller","DE89370400440532013000","123.45","CZK","Expenses 12/2026","0198f3a27c417d2e9b1a000000000001"\r\n` +
      '"Zoë Müller","DE89370400440532013000","0.05","CZK","Expenses 12/2026","second"\r\n',
  )
})

test('keeps every character of a name and a text, and doubles the quotes', () => {
  expect(listOf({ name: 'Jana "J" Nováková, Ω <&>', text: 'one\ntwo; three' })).toBe(
    `${HEADER}"Jana ""J"" Nováková, Ω <&>","CZ6508000000192000145399","123.45","CZK","one\ntwo; three","P1"\r\n`,
  )
})

test.each([
  ['=1+1', "'=1+1"],
  ['x;=1+1;-2; 3', "x;'=1+1;'-2; 3"],
  ['x"=1', `x""'=1`],
  ['\ufeff=1+1', "'=1+1"],
  ['\tx', "'\tx"],
])('no part of a name or a text becomes a formula: %j', (value, written) => {
  expect(listOf({ name: value, text: value })).toBe(
    `${HEADER}"${written}","CZ6508000000192000145399","123.45","CZK","${written}","P1"\r\n`,
  )
})

test.each(['Müller, Söhne & Co', 'Jean-Pierre Noël', 'Taxi - hotel; 1+1=2', 'jana@example.com', "D'Arc, Zoë"])(
  'an ordinary name or text is only put in quotes: %j',
  (value) => {
    expect(listOf({ name: value, text: value })).toBe(
      `${HEADER}"${value}","CZ6508000000192000145399","123.45","CZK","${value}","P1"\r\n`,
    )
  },
)

test('an end-to-end id is protected too', () => {
  expect(buildPaymentList({ ...batch, payments: [payment(batch, { id: '+1' })] })).toContain(`,"'+1"\r\n`)
})
