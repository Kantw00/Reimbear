import { readFileSync } from 'node:fs'
import { CURRENCIES } from '@reimbear/core'
import { describe, expect, test } from 'vitest'
import { buildPain001, type PaymentBatch, UnsupportedCurrency } from '../src/index.ts'
import { euroBatch, HOSTILE, payment, swissEuroExample, swissFrancExample } from './fixtures.ts'
import { deviations, EURO, EURO_FROM_SWITZERLAND, FRANC } from './structure.ts'
import { find, readXml, texts } from './xml.ts'

const expected = (name: string) => readFileSync(new URL(`expected/${name}.xml`, import.meta.url), 'utf8')
const read = (batch: PaymentBatch) => find(readXml(buildPain001(batch)), 'CstmrCdtTrfInitn')[0] ?? never()
const never = () => {
  throw new Error('The document has no message')
}

describe('the examples of the Swiss Payment Standards', () => {
  test('two payments in euros', () => {
    expect(buildPain001(swissEuroExample)).toBe(expected('euro-from-switzerland'))
  })

  test('a payment in francs', () => {
    expect(buildPain001(swissFrancExample)).toBe(expected('franc'))
  })
})

test('a payment in euros from the euro area', () => {
  expect(buildPain001(euroBatch)).toBe(expected('euro'))
})

const hostile = (batch: PaymentBatch): PaymentBatch => {
  const address = { street: HOSTILE, buildingNumber: '1 & 2', postCode: '<1>', town: HOSTILE, country: 'CH' }
  const party = { name: HOSTILE, address }
  return {
    ...batch,
    debtor: { ...batch.debtor, ...party },
    payments: [payment(batch, { creditor: { ...payment(batch).creditor, ...party }, text: HOSTILE })],
  }
}

test.each([
  ['euros', euroBatch, EURO],
  ['euros from Switzerland', swissEuroExample, EURO_FROM_SWITZERLAND],
  ['francs', swissFrancExample, FRANC],
])('the documents in %s have the structure of the standard, whatever the texts', (_, batch, structure) => {
  expect(readXml(buildPain001(batch)).attributes).toBe('xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09"')
  expect(deviations(readXml(buildPain001(batch)), structure)).toEqual([])
  expect(deviations(readXml(buildPain001(hostile(batch))), structure)).toEqual([])
})

test('the check of the structure finds what is missing, out of place or not allowed', () => {
  const document = buildPain001(euroBatch)
    .replace('<PmtMtd>TRF</PmtMtd>', '')
    .replace('<Nm>Zoe Muller</Nm>', '<Nm>Zoë Müller</Nm><Nm>twice</Nm>')
  expect(deviations(readXml(document), EURO)).toEqual([
    'Document/CstmrCdtTrfInitn/PmtInf/PmtMtd is missing',
    'Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/Cdtr/Nm: "Zoë Müller"',
    'Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/Cdtr/PstlAdr is missing',
    'Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/Cdtr/Nm is not expected there',
    'Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/Cdtr/PstlAdr is not expected there',
  ])
})

test('markup in a text stays text', () => {
  const text = `</Ustrd><Ustrd>&amp; ]]> "x" 'y'`
  const francs = { ...swissFrancExample, payments: [payment(swissFrancExample, { text })] }
  expect(texts(read(francs), 'PmtInf/CdtTrfTxInf/RmtInf/Ustrd')).toEqual([text])
  const euros = { ...euroBatch, payments: [payment(euroBatch, { text })] }
  expect(texts(read(euros), 'PmtInf/CdtTrfTxInf/RmtInf/Ustrd')).toEqual([`./Ustrd..Ustrd.+amp, )). 'x' 'y'`])
})

test('accents stay in francs and go in euros', () => {
  const name = 'Zoë Müller'
  const francs = payment(swissFrancExample, { creditor: { ...payment(swissFrancExample).creditor, name } })
  expect(texts(read({ ...swissFrancExample, payments: [francs] }), 'PmtInf/CdtTrfTxInf/Cdtr/Nm')).toEqual([name])
  expect(texts(read(euroBatch), 'PmtInf/CdtTrfTxInf/Cdtr/Nm')).toEqual(['Zoe Muller'])
})

test('a name has 70 characters in euros and 140 in francs, a message 140', () => {
  const long = (batch: PaymentBatch) => {
    const creditor = { ...payment(batch).creditor, name: 'n'.repeat(300) }
    return read({ ...batch, payments: [payment(batch, { creditor, text: 't'.repeat(300) })] })
  }
  const lengths = (batch: PaymentBatch) =>
    ['Cdtr/Nm', 'RmtInf/Ustrd'].map((path) => texts(long(batch), `PmtInf/CdtTrfTxInf/${path}`)[0]?.length)
  expect(lengths(euroBatch)).toEqual([70, 140])
  expect(lengths(swissFrancExample)).toEqual([140, 140])
})

test('leaves out what is empty', () => {
  const { creditor } = payment(euroBatch)
  const address = { street: ' ', postCode: '', town: 'Dublin', country: 'IE' }
  const batch = { ...euroBatch, payments: [payment(euroBatch, { text: ' \n', creditor: { ...creditor, address } })] }
  const [transfer = never()] = find(read(batch), 'PmtInf/CdtTrfTxInf')
  expect(find(transfer, 'Cdtr/PstlAdr')[0]?.children.map(({ name }) => name)).toEqual(['TwnNm', 'Ctry'])
  expect(find(transfer, 'RmtInf')).toEqual([])
})

test('counts and adds up exactly, beyond what floating point can hold', () => {
  const amounts = Array.from({ length: 10_000 }, (_, index) => 9_999_999_999_00 + (index % 100))
  const payments = amounts.map((amount, index) => payment(swissFrancExample, { id: `P${index}`, amount }))
  const message = read({ ...swissFrancExample, payments })
  // 10 000 × 9 999 999 999.00, and 100 times the cents from 0 to 99, which are 49.50.
  for (const level of ['GrpHdr', 'PmtInf']) {
    expect(texts(message, `${level}/NbOfTxs`)).toEqual(['10000'])
    expect(texts(message, `${level}/CtrlSum`)).toEqual(['99999999994950.00'])
  }
})

test('writes small amounts with two decimals', () => {
  const payments = [1, 10, 100, 12345].map((amount) => payment(euroBatch, { id: `P${amount}`, amount }))
  const message = read({ ...euroBatch, payments })
  expect(texts(message, 'PmtInf/CdtTrfTxInf/Amt/InstdAmt')).toEqual(['0.01', '0.10', '1.00', '123.45'])
  expect(find(message, 'PmtInf/CdtTrfTxInf/Amt/InstdAmt')[0]?.attributes).toBe('Ccy="EUR"')
})

test('the references are the ids, without the hyphens that make a UUID one character too long', () => {
  const message = read(euroBatch)
  expect(texts(message, 'GrpHdr/MsgId')).toEqual(['0198f3a27c417d2e9b1a5f0c3e8d7a61'])
  expect(texts(message, 'PmtInf/PmtInfId')).toEqual(['0198f3a27c417d2e9b1a5f0c3e8d7a61'])
  expect(texts(message, 'PmtInf/CdtTrfTxInf/PmtId/EndToEndId')).toEqual(['0198f3a27c417d2e9b1a000000000001'])
})

test('the same batch gives the same file', () => {
  expect(buildPain001(structuredClone(euroBatch))).toBe(buildPain001(euroBatch))
})

test('the bank number of a Swiss debtor loses the zeros that the IBAN adds', () => {
  const batch = { ...swissFrancExample, debtor: { ...swissFrancExample.debtor, iban: 'CH9300762011623852957' } }
  expect(texts(read(batch), 'PmtInf/DbtrAgt/FinInstnId/ClrSysMmbId/MmbId')).toEqual(['762'])
})

test.each(CURRENCIES.filter((currency) => currency !== 'EUR' && currency !== 'CHF'))(
  '%s has no file yet',
  (currency) => {
    expect(() => buildPain001({ ...euroBatch, currency })).toThrow(UnsupportedCurrency)
    expect(() => buildPain001({ ...euroBatch, currency })).toThrow(`There is no credit transfer file for ${currency}`)
  },
)
