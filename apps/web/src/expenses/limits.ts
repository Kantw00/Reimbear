import { formatAmount, formatFigures, minorDigits, type RegionalLocale } from '@reimbear/core'

/** An amount in two parts, for where its figures are larger than its currency. */
export type LimitParts = { figures: string; currency: string; isCurrencyFirst: boolean }

/**
 * The amount of a limit, as an amount is written, but without decimals when they are all zero: a limit is a round number
 * to remember, and no sum.
 */
export function limitParts(amount: number, currency: string, locale: RegionalLocale): LimitParts {
  const digits = minorDigits(currency)
  const figures = formatFigures(amount, currency, locale)
  const isRound = digits > 0 && amount % 10 ** digits === 0
  return {
    // The mark of the decimals goes with them.
    figures: isRound ? figures.slice(0, -(digits + 1)) : figures,
    currency,
    isCurrencyFirst: formatAmount(amount, currency, locale).startsWith(currency),
  }
}

/** The same as one text: `CHF 160`, or `160 EUR` where the currency stands after the figures. */
export function writeLimit(amount: number, currency: string, locale: RegionalLocale): string {
  const { figures, isCurrencyFirst } = limitParts(amount, currency, locale)
  return (isCurrencyFirst ? [currency, figures] : [figures, currency]).join('\u00a0')
}

/** An amount that was converted and only gives an idea: rounded to whole units, whatever its currency. */
export function writeAbout(amount: number, currency: string, locale: RegionalLocale): string {
  const unit = 10 ** minorDigits(currency)
  return writeLimit(Math.round(amount / unit) * unit, currency, locale)
}
