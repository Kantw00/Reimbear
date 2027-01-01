import { expect, test } from 'vitest'
import {
  buildPaymentList,
  hasApostrophes,
  type ListBatch,
  type NationalAccount,
  type PaymentBatch,
} from '../src/index.ts'
import { euroBatch, payment, swissFrancExample } from './fixtures.ts'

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

const american: NationalAccount = {
  ...{ country: 'US', bankCode: '021000021', branchCode: '', accountNumber: '00123456789', bankName: 'First Bank' },
  accountType: 'checking',
}
/** The address of Zoë Müller, whose house and postcode a spreadsheet would read as numbers. */
const BERLIN = `"Hauptstraße","'1","'10115","Berlin","DE"`

/** A list that pays these accounts, from an account without an IBAN. */
const listFor = (...accounts: NationalAccount[]) => {
  const { name, address } = payment(batch).creditor
  const paid: ListBatch = {
    ...batch,
    debtor: { name: 'Acme', address, national: american },
    payments: [
      payment(batch, { id: 'P0' }),
      ...accounts.map((national, index) => ({
        ...payment(batch, { id: `P${index + 1}` }),
        creditor: { name, address, national },
      })),
    ],
  }
  return buildPaymentList(paid).split('\r\n')
}

test('an account without an IBAN has its numbers in columns after the others, which stay where they are', () => {
  const { accountType: _, ...untyped } = american
  const canadian = { ...untyped, country: 'CA', bankCode: '003', branchCode: '00011', accountNumber: '1234567' }
  const kenyan = { ...untyped, country: 'KE', bankCode: '', accountNumber: '01 / 234-5', bankName: '=1+1' }
  const [header, first, second, third, fourth] = listFor(american, canadian, kenyan)
  expect(header).toBe(
    '\ufeff"Name","IBAN","Amount","Currency","Text","End-to-end ID","Kind of number","Account number",' +
      '"Kind of account","Kind of bank code","Bank code","Branch code","Bank","Country of the bank","Street",' +
      '"Building number","Postcode","Town","Country of the address"',
  )
  const { iban } = payment(batch).creditor
  expect(first).toBe(
    `"Zoë Müller","${iban}","123.45","CZK","Expenses 12/2026","P0","IBAN","","","","","","","",${BERLIN}`,
  )
  // Without the apostrophe a spreadsheet takes the zeros off, and rounds what has more than fifteen digits.
  expect(second).toBe(
    `"Zoë Müller","","123.45","CZK","Expenses 12/2026","P1","Account number","'00123456789",` +
      `"Checking","Routing number","'021000021","","First Bank","US",${BERLIN}`,
  )
  expect(third).toContain(
    `"Account number","'1234567","","Institution and transit number","'003","'00011","First Bank","CA"`,
  )
  expect(fourth).toContain(`"Account number","'01 / 234-5","","Bank code","","","'=1+1","KE"`)
})

// "12/2 changes to 2-Dec", and an apostrophe stops it:
// https://support.microsoft.com/en-us/office/stop-automatically-changing-numbers-to-dates-452bd2db-cc96-47d1-81e4-72cec11c4ed8
test.each(['12E5', '12/2', '1/2', '12-11', '2011-1', '12-3140', '1.50', '0012.50', 'MAR1', '00 12'])(
  'a spreadsheet cannot read %s as a day, an amount or a power of ten',
  (number) => {
    const numbers = { country: 'KE', branchCode: '', bankName: 'A bank' }
    const [, , line] = listFor({ ...numbers, bankCode: number, accountNumber: number })
    expect(line).toContain(`"Account number","'${number}","","Bank code","'${number}","","A bank","KE"`)
  },
)

test('a house number, a postcode and a street that start with a digit stay as they are too', () => {
  const address = { street: '1-2-3', buildingNumber: '12/2', postCode: '01067', town: 'Dresden', country: 'DE' }
  const creditor = { ...payment(batch).creditor, address, iban: undefined, national: american }
  const { iban: _, ...withoutIban } = creditor
  const list = buildPaymentList({ ...batch, payments: [{ ...payment(batch), creditor: withoutIban }] })
  expect(list).toContain(`"US","'1-2-3","'12/2","'01067","Dresden","DE"\r\n`)
})

test('an IBAN abroad has the address beside it, where a file for the bank would reach the others', () => {
  const abroad = { ...payment(swissFrancExample).creditor, iban: 'DE62007620110623852957' }
  const inFrancs: ListBatch = { ...swissFrancExample, payments: [{ ...payment(swissFrancExample), creditor: abroad }] }
  expect(buildPaymentList(inFrancs)).toContain(`"IBAN","","","","","","","","Rosenauweg","'4","'8036","Zurich","CH"`)
  expect(hasApostrophes(inFrancs)).toBe(true)
  // At home an IBAN is enough, and so it is in the lists that the other currencies had before.
  expect(hasApostrophes(swissFrancExample)).toBe(false)
  expect(hasApostrophes(batch)).toBe(false)
  // A company elsewhere never had a list.
  const debtor = { ...batch.debtor, iban: 'TR330006100519786457841326' }
  expect(hasApostrophes({ ...batch, currency: 'TRY', debtor })).toBe(true)
})

test('a list in kronor from Sweden stays as it was for an IBAN abroad, until somebody in it has no IBAN', () => {
  const debtor = { ...batch.debtor, iban: 'SE4550000000058398257466' }
  const inKronor: ListBatch = { ...batch, currency: 'SEK', debtor }
  expect(buildPaymentList(inKronor).split('\r\n')[0]).toBe(HEADER.trimEnd())
  const { name, address } = payment(batch).creditor
  const payments = [
    ...inKronor.payments,
    { ...payment(batch, { id: 'P1' }), creditor: { name, address, national: american } },
  ]
  // Then everybody has an address, also those with an IBAN.
  const [, german] = buildPaymentList({ ...inKronor, payments }).split('\r\n')
  expect(german).toContain(`"IBAN","","","","","","","",${BERLIN}`)
})

test.each([
  ['Sheikh Zayed Road', undefined, '', 'Dubai', false],
  // An apostrophe that belongs to the name is none of ours.
  ['Kerkstraat', undefined, '', "'s-Hertogenbosch", false],
  ['Sheikh Zayed Road', '12/2', '', 'Dubai', true],
  ['1st Street', undefined, '', 'Dubai', true],
  ['Sheikh Zayed Road', undefined, '00000', 'Dubai', true],
])('says that there are apostrophes only if there are: %s %s %s %s', (street, buildingNumber, postCode, town, are) => {
  const address = { street, ...(buildingNumber !== undefined && { buildingNumber }), postCode, town, country: 'AE' }
  const creditor = { name: 'Ann', address, iban: 'AE070331234567890123456' }
  const paid: ListBatch = { ...swissFrancExample, payments: [{ ...payment(swissFrancExample), creditor }] }
  expect(hasApostrophes(paid)).toBe(are)
})

test('an account whose numbers are not right is refused', () => {
  expect(() => listFor({ ...american, bankCode: '021000022' })).toThrow(/invalid-account/)
})
