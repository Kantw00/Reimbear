import { formatNumber, type RegionalLocale } from '@reimbear/core'

/**
 * What a reading costs, in round figures for whoever decides on it: the prices of the provider for the model that
 * `@reimbear/reading` uses, read on this day. That package has the exact ones.
 */
export const PRICES_READ_ON = '2026-12-26'
export const DOLLARS_FOR_A_THOUSAND = 1

/** What a receipt of one page takes at most: its image, the rules that go with it and an ordinary answer. */
const TOKENS_OF_A_RECEIPT = 9_200
/** Most of the tokens of a reading are those of the image, which cost less than those of the answer. */
const DOLLARS_FOR_A_TOKEN = 2 / 10_000_000

/** How far a budget goes, with two figures that count: more would promise too much. */
export function whatFor(tokens: number): { receipts: number; dollars: number } {
  return { receipts: rounded(tokens / TOKENS_OF_A_RECEIPT), dollars: rounded(tokens * DOLLARS_FOR_A_TOKEN) }
}

const rounded = (value: number) => Number(value.toPrecision(2))

/** An amount in dollars. One that is less than a cent is said to be so, and not to be nothing. */
export function dollarsIn(locale: RegionalLocale, amount: number): string {
  const format = (value: number, digits: number) =>
    formatNumber(value, locale, {
      style: 'currency',
      currency: 'USD',
      currencyDisplay: 'narrowSymbol',
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })
  if (amount > 0 && amount < 0.01) return `< ${format(0.01, 2)}`
  return format(amount, Number.isInteger(amount) ? 0 : 2)
}
