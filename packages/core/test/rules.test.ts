import { describe, expect, test } from 'vitest'
import { type CheckedExpense, checkExpense, type ExpenseRule } from '../src/index.ts'

const LUNCH: CheckedExpense = {
  id: 'lunch',
  personId: 'anna',
  category: 'meal',
  date: '2026-03-10',
  merchant: 'Café de la Gare',
  amount: 4_650,
  currency: 'EUR',
  companyAmount: 4_400,
  hasReceipt: true,
  receiptHash: 'hash-1',
}

function check(
  expense: Partial<CheckedExpense>,
  rules: readonly ExpenseRule[],
  context: { submittedOn?: string; others?: readonly CheckedExpense[] } = {},
) {
  return checkExpense({ ...LUNCH, ...expense }, rules, {
    companyCurrency: 'CHF',
    submittedOn: '2026-03-10',
    others: [],
    ...context,
  })
}

describe('limit', () => {
  const rule: ExpenseRule = { kind: 'limit', category: 'meal', max: 4_400, currency: 'CHF', level: 'warn' }

  test('finds an amount above the limit, in the currency of the company', () => {
    expect(check({ companyAmount: 4_400 }, [rule])).toEqual([])
    expect(check({ companyAmount: 4_401 }, [rule])).toEqual([{ kind: 'limit', level: 'warn' }])
  })

  test('leaves the other categories alone', () => {
    expect(check({ companyAmount: 90_000, category: 'hotel' }, [rule])).toEqual([])
  })

  test('takes a category for an identifier, never for a name that can be written in several ways', () => {
    const category = '0198f3a2-7c41-7d2e-9b1a-00000000abcd'
    const byId = { ...rule, category }
    expect(check({ companyAmount: 4_401, category }, [byId])).toEqual([{ kind: 'limit', level: 'warn' }])
    expect(check({ companyAmount: 4_401, category: category.toUpperCase() }, [byId])).toEqual([])
    expect(check({ companyAmount: 4_401, category: ' meal' }, [rule])).toEqual([])
  })
})

describe('receipt-required', () => {
  const rule: ExpenseRule = { kind: 'receipt-required', above: 2_000, currency: 'CHF', level: 'block' }

  test('finds a missing receipt above the amount only', () => {
    expect(check({ hasReceipt: false, companyAmount: 2_001 }, [rule])).toEqual([
      { kind: 'receipt-required', level: 'block' },
    ])
    expect(check({ hasReceipt: false, companyAmount: 2_000 }, [rule])).toEqual([])
    expect(check({ hasReceipt: true, companyAmount: 2_001 }, [rule])).toEqual([])
  })
})

describe('max-delay', () => {
  const rule: ExpenseRule = { kind: 'max-delay', days: 30, level: 'warn' }
  const finding = { kind: 'max-delay', level: 'warn' }

  test.each([
    { date: '2026-03-10', submittedOn: '2026-04-09', findings: [] },
    { date: '2026-03-10', submittedOn: '2026-04-10', findings: [finding] },
    { date: '2024-02-01', submittedOn: '2024-03-02', findings: [] },
    { date: '2026-02-01', submittedOn: '2026-03-04', findings: [finding] },
    { date: '2027-03-10', submittedOn: '2026-03-10', findings: [] },
  ])('$date submitted on $submittedOn', ({ date, submittedOn, findings }) => {
    expect(check({ date }, [rule], { submittedOn })).toEqual(findings)
  })

  test.each(['10.03.2026', '2026-02-30', '2026-3-10', '2026-03-10T12:00:00Z', ''])('refuses the date %j', (date) => {
    expect(() => check({ date }, [rule])).toThrow(RangeError)
    expect(() => check({}, [rule], { submittedOn: date })).toThrow(RangeError)
  })
})

describe('duplicate', () => {
  const rule: ExpenseRule = { kind: 'duplicate', level: 'block' }
  const other: CheckedExpense = { ...LUNCH, id: 'other', receiptHash: 'hash-2' }
  const finding = { kind: 'duplicate', level: 'block', otherId: 'other' }

  test('names the other expense of the same person, date, amount, currency and merchant', () => {
    expect(check({}, [rule], { others: [other] })).toEqual([finding])
  })

  test.each(['CAFE DE LA GARE', 'café  de la   gare ', 'Café de la Gare.', 'Cafe\u0301 de la Gare'])(
    'compares the merchant without its spelling: %j',
    (merchant) => {
      expect(check({}, [rule], { others: [{ ...other, merchant }] })).toEqual([finding])
    },
  )

  test.each<Partial<CheckedExpense>>([
    { personId: 'bruno' },
    { date: '2026-03-11' },
    { amount: 4_651 },
    { currency: 'CHF' },
    { merchant: 'Café du Port' },
  ])('is not one with another %j', (difference) => {
    expect(check({}, [rule], { others: [{ ...other, ...difference }] })).toEqual([])
  })

  test('is any expense with the same file, even one of another person', () => {
    const sameFile = { ...other, personId: 'bruno', merchant: 'Hotel', amount: 1, receiptHash: 'hash-1' }
    expect(check({}, [rule], { others: [sameFile] })).toEqual([finding])
  })

  test('is not one because both have no file', () => {
    const noFile = { ...other, personId: 'bruno', receiptHash: null }
    expect(check({ receiptHash: null }, [rule], { others: [noFile] })).toEqual([])
  })

  test('is not the expense itself', () => {
    expect(check({}, [rule], { others: [LUNCH] })).toEqual([])
    // Even as it was before a change, and beside a real duplicate.
    expect(check({ merchant: 'Hotel' }, [rule], { others: [LUNCH] })).toEqual([])
    expect(check({}, [rule], { others: [LUNCH, other] })).toEqual([finding])
  })

  test('names each of several', () => {
    expect(check({}, [rule], { others: [other, { ...other, id: 'third' }] })).toEqual([
      finding,
      { ...finding, otherId: 'third' },
    ])
  })
})

describe('checkExpense', () => {
  test('finds nothing without rules', () => {
    expect(check({ hasReceipt: false }, [])).toEqual([])
  })

  test('returns the blocking findings first, each group in the order of the rules', () => {
    const rules: ExpenseRule[] = [
      { kind: 'max-delay', days: 1, level: 'warn' },
      { kind: 'receipt-required', above: 0, currency: 'CHF', level: 'block' },
      { kind: 'limit', category: 'meal', max: 100, currency: 'CHF', level: 'warn' },
      { kind: 'limit', category: 'meal', max: 200, currency: 'CHF', level: 'block' },
    ]
    expect(check({ hasReceipt: false }, rules, { submittedOn: '2026-04-10' })).toEqual([
      { kind: 'receipt-required', level: 'block' },
      { kind: 'limit', level: 'block' },
      { kind: 'max-delay', level: 'warn' },
      { kind: 'limit', level: 'warn' },
    ])
  })

  test('refuses a rule in another currency than the one of the company, even for another category', () => {
    const rule: ExpenseRule = { kind: 'limit', category: 'hotel', max: 100, currency: 'EUR', level: 'warn' }
    expect(() => check({}, [rule])).toThrow(RangeError)
  })

  test('refuses amounts that are not whole', () => {
    const rule: ExpenseRule = { kind: 'limit', category: 'meal', max: 100, currency: 'CHF', level: 'warn' }
    expect(() => check({ companyAmount: 44.5 }, [rule])).toThrow(RangeError)
    expect(() => check({}, [{ ...rule, max: Number.NaN }])).toThrow(RangeError)
  })
})
