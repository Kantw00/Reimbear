import { describe, expect, it } from 'vitest'
import { estimateCost } from '../src/index.ts'

// The price of Claude Haiku 5.5, read on 26 December 2026: $0.10 for a million tokens of input, $0.50 for a million
// tokens of output. https://platform.claude.com/docs/en/about-claude/pricing
describe('estimateCost', () => {
  it.each([
    // 1,200 x 0.10 / 1,000,000 = 0.00012, and 180 x 0.50 / 1,000,000 = 0.00009.
    [1200, 180, '0.00021'],
    [1, 0, '0.0000001'],
    [0, 1, '0.0000005'],
    [0, 0, '0'],
    [1_000_000, 0, '0.1'],
    [10_000_000, 0, '1'],
    // A year of receipts, all together: 0.3 + 0.1000005.
    [3_000_000, 200_001, '0.4000005'],
    // Beyond what a floating point number holds: 900,719,925.4740991 for the input alone.
    [Number.MAX_SAFE_INTEGER, 0, '900719925.4740991'],
  ])('%i tokens of input and %i of output cost %s dollars', (inputTokens, outputTokens, amount) => {
    expect(estimateCost({ inputTokens, outputTokens })).toEqual({ amount, currency: 'USD' })
  })

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('refuses %d tokens', (tokens) => {
    expect(() => estimateCost({ inputTokens: tokens, outputTokens: 0 })).toThrow(RangeError)
    expect(() => estimateCost({ inputTokens: 0, outputTokens: tokens })).toThrow(RangeError)
  })
})
