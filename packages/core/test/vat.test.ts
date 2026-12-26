import { describe, expect, test } from 'vitest'
import { sumVat, vatFits, vatOf } from '../src/index.ts'

describe('vatOf', () => {
  test.each([
    // 100.00 × 8.1 / 108.1 = 7.4931
    { gross: 10_000, rate: 810, vat: 749, net: 9_251 },
    // 120.00 × 20 / 120 = 20
    { gross: 12_000, rate: 2_000, vat: 2_000, net: 10_000 },
    // 10.55 × 5.5 / 105.5 = 0.55
    { gross: 1_055, rate: 550, vat: 55, net: 1_000 },
    { gross: 10_000, rate: 0, vat: 0, net: 10_000 },
    { gross: 0, rate: 810, vat: 0, net: 0 },
    // 0.03 × 20 / 120 = 0.005, exactly half a cent
    { gross: 3, rate: 2_000, vat: 1, net: 2 },
    { gross: -3, rate: 2_000, vat: -1, net: -2 },
  ])('$gross at $rate', ({ gross, rate, vat, net }) => {
    expect(vatOf(gross, rate)).toEqual({ vat, net })
  })

  test('keeps every digit of the largest amount', () => {
    // 9007199254740991 / 6 = 1501199875790165.17
    expect(vatOf(Number.MAX_SAFE_INTEGER, 2_000)).toEqual({ vat: 1_501_199_875_790_165, net: 7_505_999_378_950_826 })
  })

  test.each([
    [10.5, 810],
    [Number.NaN, 810],
    [10_000, 8.1],
    [10_000, -810],
  ])('refuses %d at %d', (gross, rate) => {
    expect(() => vatOf(gross, rate)).toThrow(RangeError)
  })
})

describe('sumVat', () => {
  test('adds the lines of one rate before it takes the VAT', () => {
    // Two lines of 0.03 hold 0.01 of VAT together, and would hold 0.02 if each was rounded.
    expect(
      sumVat([
        { rate: 2_000, gross: 3 },
        { rate: 2_000, gross: 3 },
      ]),
    ).toEqual({ gross: 6, vat: 1, net: 5, byRate: [{ rate: 2_000, gross: 6, vat: 1, net: 5 }] })
  })

  test('lists the rates from high to low, and its totals are the sums of the list', () => {
    // 50.00 × 2.6 / 102.6 = 1.267; 100.00 × 8.1 / 108.1 = 7.4931
    expect(
      sumVat([
        { rate: 260, gross: 2_000 },
        { rate: 810, gross: 10_000 },
        { rate: 0, gross: 500 },
        { rate: 260, gross: 3_000 },
      ]),
    ).toEqual({
      gross: 15_500,
      vat: 876,
      net: 14_624,
      byRate: [
        { rate: 810, gross: 10_000, vat: 749, net: 9_251 },
        { rate: 260, gross: 5_000, vat: 127, net: 4_873 },
        { rate: 0, gross: 500, vat: 0, net: 500 },
      ],
    })
  })

  test('of no line is zero', () => {
    expect(sumVat([])).toEqual({ gross: 0, vat: 0, net: 0, byRate: [] })
  })

  test('is exact even when a sum on the way is too large for a number', () => {
    // 9,007,199,254,740,991 + 2 is not a number that JavaScript holds, and rounding it would lose one unit.
    const most = Number.MAX_SAFE_INTEGER
    const lines = [most, 2, -most].map((gross) => ({ rate: 0, gross }))
    expect(sumVat(lines)).toMatchObject({ gross: 2, vat: 0, net: 2 })
    // The same between two rates: the partial sums go from the highest rate to the lowest.
    const rates = sumVat([
      { rate: 2, gross: most },
      { rate: 1, gross: 2 },
      { rate: 0, gross: -most },
    ])
    expect(rates.gross).toBe(2)
    expect(rates.net + rates.vat).toBe(2)
  })

  test('refuses a sum that a number cannot hold', () => {
    const most = { rate: 0, gross: Number.MAX_SAFE_INTEGER }
    expect(() => sumVat([most, { rate: 0, gross: 1 }])).toThrow(RangeError)
    expect(() => sumVat([most, { rate: 810, gross: 1 }])).toThrow(RangeError)
  })

  test('refuses a line that is not whole, even when the sum would be', () => {
    const half = { rate: 810, gross: 0.5 }
    expect(() => sumVat([half, half])).toThrow(RangeError)
  })
})

describe('vatFits', () => {
  test('accepts the VAT of the rate, and one unit more or less', () => {
    // 1.50 × 8.1 / 108.1 = 0.1124: too small for several lines
    expect([9, 10, 11, 12, 13].map((vat) => vatFits(150, vat, 810))).toEqual([false, true, true, true, false])
  })

  test('accepts what the rounding of each line can add', () => {
    // Three lines of 1.03 at 20% hold 0.1717 each, printed 0.17: 0.51, where 3.09 holds 0.515, rounded to 0.52.
    expect(vatFits(309, 51, 2_000)).toBe(true)
    // Ten lines of 1.05 at 20% hold 0.175 each, printed 0.18: 1.80, where 10.50 holds 1.75.
    expect(vatFits(1_050, 180, 2_000)).toBe(true)
    expect(vatFits(1_050, 181, 2_000)).toBe(false)
  })

  test('never accepts more than five units, whatever the amount', () => {
    expect(vatFits(1_000_000, 74_931 + 5, 810)).toBe(true)
    expect(vatFits(1_000_000, 74_931 + 6, 810)).toBe(false)
    expect(vatFits(1_000_000, 74_931 - 6, 810)).toBe(false)
  })

  test('flags the VAT of another rate', () => {
    // 100.00 holds 7.49 at 8.1%, 7.15 at 7.7% and 2.53 at 2.6%.
    expect(vatFits(10_000, 715, 810)).toBe(false)
    expect(vatFits(10_000, 253, 810)).toBe(false)
  })

  test('nothing is rounded at a rate of zero, so any VAT is wrong', () => {
    expect(vatFits(10_000, 0, 0)).toBe(true)
    expect(vatFits(10_000, 1, 0)).toBe(false)
  })

  test('works for a refund', () => {
    expect(vatFits(-10_000, -749, 810)).toBe(true)
    expect(vatFits(-10_000, 749, 810)).toBe(false)
  })

  test('refuses a VAT amount that is not whole', () => {
    expect(() => vatFits(10_000, 7.49, 810)).toThrow(RangeError)
  })
})
