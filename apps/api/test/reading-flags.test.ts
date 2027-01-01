import type { ReceiptFields } from '@reimbear/reading'
import { describe, expect, test } from 'vitest'
import type { ExpenseLineRow, ExpenseRow, ExpenseTaxRow } from '../src/db/expense-schema.ts'
import { readingFindings } from '../src/reading/flags.ts'
import { LUNCH_FIELDS } from './support/reading-provider.ts'

/** What was sent for the lunch in Switzerland, as it was read unless said. */
function sent({
  row = {},
  lines = [{ vatRate: 810, gross: 4650, vat: 348 }],
  taxes = [],
  reading = {},
}: {
  row?: Partial<ExpenseRow>
  lines?: { vatRate: number; gross: number; vat: number }[]
  taxes?: { label: string; rate: number | null; amount: number }[]
  reading?: Partial<ReceiptFields> | null
}) {
  const lunch = {
    receiptId: 'a receipt',
    merchant: 'Café du Port',
    merchantLatin: null,
    country: 'CH',
    spentOn: '2026-12-24',
    currency: 'CHF',
    amount: 4650,
    confirmedFields: [] as string[],
  }
  return {
    row: { ...lunch, ...row } as ExpenseRow,
    lines: lines as ExpenseLineRow[],
    taxes: taxes as ExpenseTaxRow[],
    trip: null,
    reading: reading && { ...LUNCH_FIELDS, ...reading },
    findings: [],
  }
}
const flagsOf = (input: Parameters<typeof sent>[0]) =>
  readingFindings(sent(input), 'CH', true).map(({ kind, detail }) => [kind, detail?.fields])
const none = { value: null, certain: false }
const doubted = <T>(value: T) => ({ value, certain: false })

describe('an expense beside what was read on its receipt', () => {
  test('has nothing to flag when it says the same', () => {
    expect(readingFindings(sent({}), 'CH', true)).toEqual([])
    // Spaces that nobody sees are no change.
    expect(flagsOf({ reading: { merchant: { value: ' Café  du\nPort ', certain: true } } })).toEqual([])
  })

  test('is flagged for each field that differs, with both values, however sure the reading was', () => {
    const row = { merchant: 'Le Port', country: 'CH', spentOn: '2026-12-23', amount: 5000 }
    const changed = [
      { field: 'merchant', read: 'Café du Port', sent: 'Le Port' },
      { field: 'spentOn', read: '2026-12-24', sent: '2026-12-23' },
      { field: 'amount', read: '46.50', sent: '50.00' },
    ]
    expect(flagsOf({ row })).toEqual([['differs-from-reading', changed]])
    const reading = { merchant: doubted('Café du Port'), date: doubted('2026-12-24'), total: doubted(4650) }
    expect(flagsOf({ row, reading })).toEqual([['differs-from-reading', changed]])
  })

  test('is flagged for a name in Latin letters that is not the one that was read', () => {
    const reading = { merchant: { value: '東京カラオケ', certain: true }, merchantLatin: 'Tokyo Karaoke' }
    const row = { merchant: '東京カラオケ', merchantLatin: 'Tokyo Karaoke' }
    expect(flagsOf({ row, reading })).toEqual([])
    expect(flagsOf({ row: { ...row, merchantLatin: null }, reading })).toEqual([])
    expect(flagsOf({ row: { ...row, merchantLatin: 'Tokyo Office Supplies' }, reading })).toEqual([
      ['differs-from-reading', [{ field: 'merchantLatin', read: 'Tokyo Karaoke', sent: 'Tokyo Office Supplies' }]],
    ])
    // The name on the receipt is in Latin letters already, so the reading has no other.
    expect(flagsOf({ row: { merchantLatin: 'Office Supplies' } })).toEqual([
      ['typed-by-hand', [{ field: 'merchantLatin', read: null, sent: 'Office Supplies' }]],
    ])
  })

  test('compares amounts as they are written, whatever the decimals of the currency', () => {
    const taxes = { value: [{ label: 'TVA', rate: 810, amount: 348 }], certain: true }
    const yen = { currency: { value: 'JPY', certain: true }, total: { value: 4650, certain: true }, taxes }
    expect(flagsOf({ reading: yen })).toEqual([
      [
        'differs-from-reading',
        [
          { field: 'currency', read: 'JPY', sent: 'CHF' },
          { field: 'amount', read: '4650', sent: '46.50' },
          { field: 'taxes', read: '8.1% 348', sent: '8.1% 3.48' },
        ],
      ],
    ])
    const lines = [{ vatRate: 810, gross: 465_000, vat: 34_800 }]
    expect(flagsOf({ row: { amount: 465_000 }, lines, reading: yen })).toEqual([
      ['differs-from-reading', [{ field: 'currency', read: 'JPY', sent: 'CHF' }]],
    ])
  })

  test('compares the VAT at home by rate, whatever the order and the lines without any', () => {
    const lines = [
      { vatRate: 0, gross: 200, vat: 0 },
      { vatRate: 260, gross: 1026, vat: 26 },
      { vatRate: 810, gross: 3243, vat: 243 },
    ]
    const label = 'TVA'
    const read = [
      { label, rate: 810, amount: 200 },
      { label, rate: 260, amount: 26 },
      { label, rate: 810, amount: 43 },
    ]
    expect(flagsOf({ lines, reading: { taxes: { value: read, certain: true } } })).toEqual([])
    expect(flagsOf({ lines })).toEqual([
      ['differs-from-reading', [{ field: 'taxes', read: '8.1% 3.48', sent: '2.6% 0.26, 8.1% 2.43' }]],
    ])
    // The receipt prints no tax, and the other way round.
    expect(flagsOf({ reading: { taxes: { value: [], certain: true } } })).toEqual([
      ['differs-from-reading', [{ field: 'taxes', read: '', sent: '8.1% 3.48' }]],
    ])
    expect(flagsOf({ lines: [{ vatRate: 0, gross: 4650, vat: 0 }] })).toEqual([
      ['differs-from-reading', [{ field: 'taxes', read: '8.1% 3.48', sent: '' }]],
    ])
  })

  test('compares the taxes of another country', () => {
    const row = { country: 'US', currency: 'USD', amount: 5000 }
    const tax = { label: 'Sales Tax', rate: null, amount: 380 }
    const reading = {
      country: { value: 'US', certain: true },
      currency: { value: 'USD', certain: true },
      total: { value: 5000, certain: true },
      taxes: { value: [tax], certain: true },
    }
    const lines = [{ vatRate: 0, gross: 5000, vat: 0 }]
    expect(flagsOf({ row, lines, taxes: [{ ...tax, label: 'City tax' }], reading })).toEqual([])
    expect(flagsOf({ row, lines, taxes: [{ ...tax, amount: 300 }], reading })).toEqual([
      ['differs-from-reading', [{ field: 'taxes', read: '3.80', sent: '3.00' }]],
    ])
  })

  test('is flagged when the person confirmed what was doubted, and not before', () => {
    const reading = { total: doubted(4650), date: doubted('2026-12-24') }
    expect(flagsOf({ reading })).toEqual([])
    expect(flagsOf({ reading, row: { confirmedFields: ['total'] } })).toEqual([
      ['doubted-by-reading', [{ field: 'amount', read: '46.50', sent: '46.50' }]],
    ])
    // Another value is no confirmation of the one that was read.
    expect(flagsOf({ reading, row: { confirmedFields: ['date'], spentOn: '2026-12-20' } })).toEqual([
      ['differs-from-reading', [{ field: 'spentOn', read: '2026-12-24', sent: '2026-12-20' }]],
    ])
  })

  test('is typed by hand where nothing was read, field by field or as a whole', () => {
    expect(flagsOf({ reading: { merchant: none, taxes: none }, row: { amount: 4600 } })).toEqual([
      ['differs-from-reading', [{ field: 'amount', read: '46.50', sent: '46.00' }]],
      [
        'typed-by-hand',
        [
          { field: 'merchant', read: null, sent: 'Café du Port' },
          { field: 'taxes', read: null, sent: '8.1% 3.48' },
        ],
      ],
    ])
    expect(flagsOf({ reading: null })).toEqual([['typed-by-hand', undefined]])
    expect(flagsOf({ reading: null, row: { receiptId: null } })).toEqual([])
    // Where receipts are not read, every expense is typed: that says nothing of this one.
    expect(readingFindings(sent({ reading: null }), 'CH', false)).toEqual([])
  })

  test('says nothing yet of a field that is empty', () => {
    const row = { merchant: null, country: null, spentOn: null, currency: null, amount: null }
    expect(flagsOf({ row, lines: [] })).toEqual([])
    expect(flagsOf({ lines: [] })).toEqual([])
  })

  test('says nothing of a form that holds only the country and the currency that it starts with', () => {
    const row = { merchant: null, spentOn: null, amount: null, country: 'CH', currency: 'CHF' }
    const nothing = { merchant: none, country: none, date: none, total: none, currency: none, taxes: none }
    expect(flagsOf({ row, lines: [], reading: null })).toEqual([])
    expect(flagsOf({ row, lines: [], reading: nothing })).toEqual([])
    expect(flagsOf({ row: { ...row, spentOn: '2026-12-24' }, lines: [], reading: null })).toEqual([
      ['typed-by-hand', undefined],
    ])
    expect(flagsOf({ row: { ...row, amount: 4650 }, lines: [], reading: nothing })).toEqual([
      [
        'typed-by-hand',
        [
          { field: 'country', read: null, sent: 'CH' },
          { field: 'currency', read: null, sent: 'CHF' },
          { field: 'amount', read: null, sent: '46.50' },
        ],
      ],
    ])
  })
})

test('at home too, a company that keeps its taxes as printed has them compared as they are printed', () => {
  // New York City: 8.875%, which has no place among our rates. https://www.tax.ny.gov/pdf/publications/sales/pub718.pdf
  const taxes = [{ label: 'Sales Tax', rate: null, amount: 379 }]
  const spent = {
    ...{ row: { country: 'US' }, lines: [{ vatRate: 0, gross: 4650, vat: 0 }], taxes },
    reading: { country: { value: 'US', certain: true }, taxes: { value: taxes, certain: true } },
  }
  expect(readingFindings(sent(spent), null, true)).toEqual([])
  const [finding] = readingFindings(sent({ ...spent, taxes: [] }), null, true)
  expect(finding).toMatchObject({
    kind: 'differs-from-reading',
    detail: { fields: [{ field: 'taxes', read: '3.79', sent: '' }] },
  })
})
