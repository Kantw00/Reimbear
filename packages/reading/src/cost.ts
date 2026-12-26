import type { Usage } from './types.ts'

/**
 * What the provider asks for a million tokens of the model that `createClaudeReader` uses, in cents of a dollar. A
 * prompt of more than 100,000 tokens costs more, but five images and the instruction never come near.
 */
const PRICE = {
  inputCentsPerMillion: 10,
  outputCentsPerMillion: 50,
  source: 'https://platform.claude.com/docs/en/about-claude/pricing',
  readOn: '2026-12-26',
} as const

// A million tokens, times a hundred cents.
const DECIMALS = 8

/**
 * What a reading costs, or many readings whose tokens were added up, as an exact decimal text. It is an estimate: the
 * provider bills the account of the company at the price of the day, and may add taxes.
 */
export function estimateCost(usage: Usage): { amount: string; currency: 'USD' } {
  const cost =
    tokens(usage.inputTokens) * BigInt(PRICE.inputCentsPerMillion) +
    tokens(usage.outputTokens) * BigInt(PRICE.outputCentsPerMillion)
  const digits = String(cost).padStart(DECIMALS + 1, '0')
  const amount = `${digits.slice(0, -DECIMALS)}.${digits.slice(-DECIMALS)}`.replace(/\.?0+$/, '')
  return { amount, currency: 'USD' }
}

function tokens(count: number): bigint {
  if (!Number.isSafeInteger(count) || count < 0) throw new RangeError(`Not a number of tokens: ${count}`)
  return BigInt(count)
}
