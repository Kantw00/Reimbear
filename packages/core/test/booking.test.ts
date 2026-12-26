import { describe, expect, test } from 'vitest'
import { bookLines, linesOfTaxes } from '../src/index.ts'

type Expense = Parameters<typeof bookLines>[0]

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0)
const line = (gross: number, vat = 0, recoveryPercent = 100) => ({ gross, vat, recoveryPercent })

/** The same expense with every sign changed. `0 - 0` is 0, where `-0` would be another value for `toEqual`. */
const reversed = ({ amount, companyAmount, lines }: Expense): Expense => ({
  amount: 0 - amount,
  companyAmount: 0 - companyAmount,
  lines: lines.map(({ gross, vat, recoveryPercent }) => line(0 - gross, 0 - vat, recoveryPercent)),
})

/** Numbers that look random and are the same at each run (mulberry32). */
function seeded(seed: number): (min: number, max: number) => number {
  let state = seed
  return (min, max) => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return min + (((mixed ^ (mixed >>> 14)) >>> 0) % (max - min + 1))
  }
}

function randomExpenses(count: number): Expense[] {
  const between = seeded(2026)
  return Array.from({ length: count }, () => {
    const lines = Array.from({ length: between(1, 8) }, () => {
      const gross = between(1, 500_000)
      return line(gross, between(0, Math.floor(gross / 5)), between(0, 100))
    })
    return { amount: sum(lines.map(({ gross }) => gross)), companyAmount: between(1, 5_000_000), lines }
  })
}

describe('bookLines', () => {
  test('the largest line takes what rounding leaves: 100.00 EUR into 93.47 CHF', () => {
    const booked = bookLines({ amount: 10_000, companyAmount: 9_347, lines: [line(3_333), line(3_333), line(3_334)] })
    // 33.33 × 0.9347 = 31.1536 and 33.34 × 0.9347 = 31.1629: 31.15 + 31.15 + 31.16 is 0.01 short of 93.47.
    expect(booked.map(({ gross }) => gross)).toEqual([3_115, 3_115, 3_117])
  })

  test('the first of equal lines takes it', () => {
    const booked = bookLines({ amount: 300, companyAmount: 100, lines: [line(100), line(100), line(100)] })
    expect(booked.map(({ gross }) => gross)).toEqual([34, 33, 33])
  })

  test('one line has the whole amount', () => {
    // 3.48 × 43.21 / 46.50 = 3.2338, of which half is 1.615.
    expect(bookLines({ amount: 4_650, companyAmount: 4_321, lines: [line(4_650, 348, 50)] })).toEqual([
      { gross: 4_321, vat: 323, recoverable: 162 },
    ])
  })

  test('an expense in the currency of the company keeps its amounts', () => {
    const lines = [line(4_644, 348), line(506, 0, 0)]
    expect(bookLines({ amount: 5_150, companyAmount: 5_150, lines })).toEqual([
      { gross: 4_644, vat: 348, recoverable: 348 },
      { gross: 506, vat: 0, recoverable: 0 },
    ])
  })

  test.each([
    { percent: 0, recoverable: 0 },
    { percent: 80, recoverable: 278 },
    { percent: 100, recoverable: 348 },
  ])('recovers $percent% of the VAT', ({ percent, recoverable }) => {
    const [booked] = bookLines({ amount: 4_650, companyAmount: 4_650, lines: [line(4_650, 348, percent)] })
    expect(booked?.recoverable).toBe(recoverable)
  })

  test('500 expenses add up, and each other amount is rounded once', () => {
    for (const expense of randomExpenses(500)) {
      const booked = bookLines(expense)
      expect(sum(booked.map(({ gross }) => gross))).toBe(expense.companyAmount)

      const converted = (value: number) => Math.round((value * expense.companyAmount) / expense.amount)
      const largest = expense.lines.findIndex(({ gross }) => gross === Math.max(...expense.lines.map((l) => l.gross)))
      for (const [index, { gross, vat, recoveryPercent }] of expense.lines.entries()) {
        if (index !== largest) expect(booked[index]?.gross).toBe(converted(gross))
        expect(booked[index]?.vat).toBe(converted(vat))
        expect(booked[index]?.recoverable).toBe(Math.round((converted(vat) * recoveryPercent) / 100))
      }
    }
  })

  test('a trip that is worth nothing is booked as nothing', () => {
    expect(bookLines({ amount: 0, companyAmount: 0, lines: [line(0)] })).toEqual([{ gross: 0, vat: 0, recoverable: 0 }])
  })

  test('a reversal is the exact negative', () => {
    for (const expense of randomExpenses(500)) {
      const negative = bookLines(expense).map(({ gross, vat, recoverable }) => ({
        gross: 0 - gross,
        vat: 0 - vat,
        recoverable: 0 - recoverable,
      }))
      expect(bookLines(reversed(expense))).toEqual(negative)
    }
  })

  test.each<[string, Expense]>([
    ['lines that do not add up', { amount: 10_000, companyAmount: 9_347, lines: [line(9_999)] }],
    ['no line', { amount: 10_000, companyAmount: 9_347, lines: [] }],
    ['a line of an amount of zero', { amount: 0, companyAmount: 0, lines: [line(5), line(-5)] }],
    ['zero that is worth something', { amount: 0, companyAmount: 5, lines: [line(0)] }],
    ['a fraction of a cent', { amount: 100, companyAmount: 93.5, lines: [line(100)] }],
    ['a recovery above 100%', { amount: 100, companyAmount: 100, lines: [line(100, 7, 101)] }],
    ['a negative recovery', { amount: 100, companyAmount: 100, lines: [line(100, 7, -1)] }],
  ])('refuses %s', (_, expense) => {
    expect(() => bookLines(expense)).toThrow(RangeError)
  })
})

describe('linesOfTaxes', () => {
  // 3.48 × 108.1 / 8.1 = 46.443, and a rounded VAT leaves the gross open by 108.1 / 16.2 = 6.67 cents: 7 at most.
  const swiss = { rate: 810, amount: 348 }

  test('46.50 with 3.48 at 8.1% is one line', () => {
    expect(linesOfTaxes(4_650, [swiss])).toEqual([{ vatRate: 810, gross: 4_650, vat: 348 }])
  })

  test('a tip of 5.00 makes a second line at 0%', () => {
    expect(linesOfTaxes(5_150, [swiss])).toEqual([
      { vatRate: 810, gross: 4_644, vat: 348 },
      { vatRate: 0, gross: 506, vat: 0 },
    ])
  })

  test.each([
    { total: 4_651, lines: [4_651] },
    { total: 4_652, lines: [4_644, 8] },
    { total: 4_637, lines: [4_637] },
    { total: 4_636, lines: null },
  ])('rounding explains 7 cents and not 8: $total', ({ total, lines }) => {
    expect(linesOfTaxes(total, [swiss])?.map(({ gross }) => gross) ?? null).toEqual(lines)
  })

  test('several rates: the largest line takes what is missing', () => {
    // 1.00 at 10% is 11.00, and 4.00 at 20% is 24.00. Rounding explains 5.5 and 3 cents, so 6 + 3.
    const taxes = [
      { rate: 1_000, amount: 100 },
      { rate: 2_000, amount: 400 },
    ]
    expect(linesOfTaxes(3_509, taxes)).toEqual([
      { vatRate: 1_000, gross: 1_100, vat: 100 },
      { vatRate: 2_000, gross: 2_409, vat: 400 },
    ])
    expect(linesOfTaxes(3_510, taxes)?.at(-1)).toEqual({ vatRate: 0, gross: 10, vat: 0 })
  })

  test('without a tax, the total is one line at 0%', () => {
    expect(linesOfTaxes(1_200, [])).toEqual([{ vatRate: 0, gross: 1_200, vat: 0 }])
    expect(linesOfTaxes(1_200, [{ rate: 0, amount: 0 }])).toEqual([{ vatRate: 0, gross: 1_200, vat: 0 }])
  })

  test('a rate printed with no tax makes no line', () => {
    expect(linesOfTaxes(4_650, [{ rate: 260, amount: 0 }, swiss])).toEqual([{ vatRate: 810, gross: 4_650, vat: 348 }])
  })

  test('a purchase too small to hold VAT keeps its rate', () => {
    expect(linesOfTaxes(5, [{ rate: 810, amount: 0 }])).toEqual([{ vatRate: 810, gross: 5, vat: 0 }])
  })

  // A tax of 0.01 at 20% stands for 0.06, give or take 0.03, and at 2.6% for 0.39, give or take 0.20.
  test.each([
    ['0.06 with two taxes of 0.01, of which one would be left without a purchase', 6, 2_000, 2],
    ['1.90 with ten taxes of 0.01, of which one would come from a purchase below zero', 190, 260, 10],
  ])('leaves the lines to the person for %s', (_, total, rate, count) => {
    const taxes = Array.from({ length: count }, () => ({ rate, amount: 1 }))
    expect(linesOfTaxes(total, taxes)).toBeNull()
    expect(
      linesOfTaxes(
        -total,
        taxes.map((tax) => ({ ...tax, amount: -1 })),
      ),
    ).toBeNull()
  })

  test('a receipt of a few cents has a line that holds its tax', () => {
    expect(linesOfTaxes(6, [{ rate: 810, amount: 1 }])).toEqual([{ vatRate: 810, gross: 6, vat: 1 }])
  })

  test('a refund has the negative of each line', () => {
    expect(linesOfTaxes(-5_150, [{ rate: 810, amount: -348 }])).toEqual([
      { vatRate: 810, gross: -4_644, vat: -348 },
      { vatRate: 0, gross: -506, vat: 0 },
    ])
    expect(linesOfTaxes(-4_636, [{ rate: 810, amount: -348 }])).toBeNull()
  })

  test.each([
    ['a tax without a rate', [swiss, { rate: null, amount: 100 }]],
    ['a tax at 0%', [{ rate: 0, amount: 100 }]],
    ['a tax of the other sign', [{ rate: 810, amount: -348 }]],
  ])('leaves the lines to the person for %s', (_, taxes) => {
    expect(linesOfTaxes(5_150, taxes)).toBeNull()
  })

  test('refuses a negative rate and a fraction of a cent', () => {
    expect(() => linesOfTaxes(4_650, [{ rate: -810, amount: 348 }])).toThrow(RangeError)
    expect(() => linesOfTaxes(4_650, [{ rate: 810, amount: 34.8 }])).toThrow(RangeError)
    expect(() => linesOfTaxes(46.5, [])).toThrow(RangeError)
  })
})
