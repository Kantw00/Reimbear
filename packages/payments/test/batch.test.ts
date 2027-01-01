import { expect, test } from 'vitest'
import { buildPain001, buildPaymentList, InvalidBatch, type PaymentBatch } from '../src/index.ts'
import { euroBatch, payment, swissEuroExample, swissFrancExample } from './fixtures.ts'

const korunaBatch: PaymentBatch = { ...euroBatch, currency: 'CZK' }

function problems(build: (batch: PaymentBatch) => string, batch: PaymentBatch) {
  try {
    build(batch)
  } catch (error) {
    if (error instanceof InvalidBatch) return error.problems
    throw error
  }
  return []
}

test.each([
  ['a credit transfer', buildPain001, euroBatch],
  ['a list', buildPaymentList, korunaBatch],
])('%s names every problem of a batch at once', (_, build, batch) => {
  const wrong: PaymentBatch = {
    ...batch,
    id: 'x'.repeat(36),
    createdAt: new Date(Number.NaN),
    executeOn: '2026-02-30',
    debtor: { ...batch.debtor, name: ' ', iban: 'FR00' },
    payments: [
      payment(batch, { id: 'one', amount: 0 }),
      payment(batch, { id: 'one', amount: -5 }),
      payment(batch, { id: 'two', amount: 12.5, currency: 'CHF' }),
      payment(batch, { id: '/three', creditor: { ...payment(batch).creditor, name: '\u200b', iban: 'DE00' } }),
      payment(batch, { id: 'four' }),
      payment(batch, { id: 'five', creditor: { ...payment(batch).creditor, iban: 'CH4431999123000889012' } }),
    ],
  }
  expect(problems(build, wrong)).toEqual([
    { paymentId: null, code: 'invalid-batch-id' },
    { paymentId: null, code: 'invalid-creation-date' },
    { paymentId: null, code: 'invalid-execution-date' },
    { paymentId: null, code: 'debtor-name-missing' },
    { paymentId: null, code: 'debtor-invalid-iban' },
    { paymentId: 'one', code: 'invalid-amount' },
    { paymentId: 'one', code: 'duplicate-payment-id' },
    { paymentId: 'one', code: 'invalid-amount' },
    { paymentId: 'two', code: 'invalid-amount' },
    { paymentId: 'two', code: 'other-currency' },
    { paymentId: '/three', code: 'invalid-payment-id' },
    { paymentId: '/three', code: 'name-missing' },
    { paymentId: '/three', code: 'invalid-iban' },
    { paymentId: 'five', code: 'qr-iban' },
  ])
})

test.each([
  ['a credit transfer', buildPain001, euroBatch],
  ['a list', buildPaymentList, korunaBatch],
])('%s needs a payment', (_, build, batch) => {
  expect(problems(build, { ...batch, payments: [] })).toEqual([{ paymentId: null, code: 'empty-batch' }])
})

test('two ids that give the same reference are the same id', () => {
  const id = '0198f3a2-7c41-7d2e-9b1a-000000000001'
  const batch = {
    ...euroBatch,
    payments: [payment(euroBatch, { id }), payment(euroBatch, { id: id.replaceAll('-', '') })],
  }
  expect(problems(buildPain001, batch)).toEqual([{ paymentId: id.replaceAll('-', ''), code: 'duplicate-payment-id' }])
})

test('two ids that differ only in case are the same payment', () => {
  // A UUID can be written either way.
  const id = '0198f3a2-7c41-7d2e-9b1a-00000000abcd'
  const twins = (first: string, second: string) => ({
    ...euroBatch,
    payments: [payment(euroBatch, { id: first }), payment(euroBatch, { id: second })],
  })
  expect(problems(buildPain001, twins(id, id.toUpperCase()))).toEqual([
    { paymentId: id.toUpperCase(), code: 'duplicate-payment-id' },
  ])
  expect(problems(buildPain001, twins('Payment-a', 'payment-A'))).toEqual([
    { paymentId: 'payment-A', code: 'duplicate-payment-id' },
  ])
  expect(problems(buildPain001, twins('payment-a', 'payment-b'))).toEqual([])
})

test('a text of which the file would keep nothing counts as empty', () => {
  // An accent alone is a character of the Swiss set, and nothing in the basic Latin one.
  const { creditor } = payment(euroBatch)
  const accents = (batch: PaymentBatch): PaymentBatch => ({
    ...batch,
    payments: [
      payment(batch, {
        id: 'p',
        text: '¨',
        creditor: { ...payment(batch).creditor, name: '´ ¸', address: { ...creditor.address, town: '¯' } },
      }),
    ],
  })
  expect(problems(buildPain001, accents(euroBatch))).toEqual([
    { paymentId: 'p', code: 'name-missing' },
    { paymentId: 'p', code: 'town-missing' },
  ])
  expect(problems(buildPain001, accents(swissFrancExample))).toEqual([])
  const onlyText = { ...euroBatch, payments: [payment(euroBatch, { text: '¨' })] }
  expect(buildPain001(onlyText)).not.toContain('RmtInf')
})

test('the country of an address is a code of ISO 3166, or Kosovo', () => {
  const { creditor } = payment(euroBatch)
  const living = (country: string): PaymentBatch => ({
    ...euroBatch,
    payments: [payment(euroBatch, { id: 'p', creditor: { ...creditor, address: { ...creditor.address, country } } })],
  })
  for (const country of ['GB', 'JP', 'GR', 'XK']) expect(problems(buildPain001, living(country))).toEqual([])
  for (const country of ['ZZ', 'UK', 'EU', 'XX', 'gb', '']) {
    expect(problems(buildPain001, living(country))).toEqual([{ paymentId: 'p', code: 'invalid-country' }])
  }
})

test('a file in francs holds at most 99,999 payments', () => {
  // Chapter 4.1 of the implementation guidelines of 2026, at `NbOfTxs`: a message with more is rejected.
  // https://www.six-group.com/dam/download/banking-services/standardization/sps/ig-credit-transfer-sps-2026-en.pdf
  const many = (batch: PaymentBatch, count: number): PaymentBatch => {
    const one = payment(batch)
    return { ...batch, payments: Array.from({ length: count }, (_, index) => ({ ...one, id: `p${index}` })) }
  }
  expect(problems(buildPain001, many(swissFrancExample, 100_000))).toEqual([
    { paymentId: null, code: 'too-many-payments' },
  ])
  expect(buildPain001(many(swissFrancExample, 99_999))).toContain('<NbOfTxs>99999</NbOfTxs>')
  expect(problems(buildPain001, many(euroBatch, 100_000))).toEqual([])
}, 60_000)

test.each(['a//b', '/a', 'a/', ' a', 'a ', '', 'é', 'a_b', 'a\nb', 'x'.repeat(36)])(
  '%j cannot be a reference',
  (id) => {
    const batch = { ...euroBatch, payments: [payment(euroBatch, { id })] }
    expect(problems(buildPain001, batch)).toEqual([{ paymentId: id, code: 'invalid-payment-id' }])
  },
)

test('a payment may repeat the currency of its batch', () => {
  expect(problems(buildPain001, { ...euroBatch, payments: [payment(euroBatch, { currency: 'EUR' })] })).toEqual([])
})

test('a credit transfer needs addresses that the banks accept', () => {
  const { creditor } = payment(euroBatch)
  const batch: PaymentBatch = {
    ...euroBatch,
    debtor: { ...euroBatch.debtor, address: { postCode: '75015', town: '', country: 'France' } },
    payments: [
      payment(euroBatch, {
        creditor: {
          ...creditor,
          address: { buildingNumber: '1'.repeat(17), postCode: `${'2'.repeat(16)} 2`, town: ' ', country: 'de' },
        },
      }),
    ],
  }
  const paymentId = payment(euroBatch).id
  expect(problems(buildPain001, batch)).toEqual([
    { paymentId: null, code: 'debtor-town-missing' },
    { paymentId: null, code: 'debtor-invalid-country' },
    { paymentId, code: 'town-missing' },
    { paymentId, code: 'invalid-country' },
    { paymentId, code: 'post-code-too-long' },
    { paymentId, code: 'building-number-too-long' },
  ])
  // The list does not carry addresses.
  expect(problems(buildPaymentList, { ...batch, currency: 'CZK' })).toEqual([])
})

test('euros go to accounts of the SEPA countries only', () => {
  // The example of Turkey in the IBAN registry. Turkey is not in the list of the EPC.
  const outside = 'TR330006100519786457841326'
  const batch: PaymentBatch = {
    ...euroBatch,
    debtor: { ...euroBatch.debtor, iban: outside },
    payments: [payment(euroBatch, { creditor: { ...payment(euroBatch).creditor, iban: outside } })],
  }
  expect(problems(buildPain001, batch)).toEqual([
    { paymentId: null, code: 'debtor-iban-outside-scheme' },
    { paymentId: payment(euroBatch).id, code: 'iban-outside-scheme' },
  ])
})

test('francs stay between accounts in Switzerland and Liechtenstein', () => {
  const { creditor } = payment(swissFrancExample)
  const abroad = payment(swissFrancExample, { id: 'DE', creditor: { ...creditor, iban: 'DE89370400440532013000' } })
  const liechtenstein = payment(swissFrancExample, {
    id: 'LI',
    creditor: { ...creditor, iban: 'LI21088100002324013AA' },
  })
  expect(problems(buildPain001, { ...swissFrancExample, payments: [abroad, liechtenstein] })).toEqual([
    { paymentId: 'DE', code: 'iban-outside-scheme' },
  ])
  const debtor = { ...swissFrancExample.debtor, iban: 'DE89370400440532013000' }
  expect(problems(buildPain001, { ...swissFrancExample, debtor })).toEqual([
    { paymentId: null, code: 'debtor-iban-outside-scheme' },
  ])
})

test('an amount stays within the limits of the standards', () => {
  const most = (batch: PaymentBatch, amount: number) =>
    problems(buildPain001, { ...batch, payments: [payment(batch, { id: 'p', amount })] })
  expect(most(swissEuroExample, 999_999_999_99)).toEqual([])
  expect(most(swissEuroExample, 1_000_000_000_00)).toEqual([{ paymentId: 'p', code: 'amount-too-high' }])
  expect(most(swissFrancExample, 9_999_999_999_99)).toEqual([])
  expect(most(swissFrancExample, 10_000_000_000_00)).toEqual([{ paymentId: 'p', code: 'amount-too-high' }])
})

test('the message of the error is readable in a log', () => {
  expect(() => buildPain001({ ...euroBatch, payments: [] })).toThrow('The batch cannot be paid: empty-batch')
})
