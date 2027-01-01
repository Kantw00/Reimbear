import { minorDigits } from '@reimbear/core'

/** Ten to the power of how many digits a number has before its point, less those that are kept. */
const stepFor = (units: number, kept: number) => 10 ** Math.max(0, String(Math.trunc(units)).length - kept)

function rounded(amount: number, currency: string, stepOf: (units: number) => number): number {
  const unit = 10 ** minorDigits(currency)
  const step = stepOf(amount / unit)
  // Nothing becomes free because it is small.
  return Math.max(step, Math.round(amount / unit / step) * step) * unit
}

/** An amount that somebody could have chosen, for an example: 46.50 becomes 45, 181.35 becomes 180. */
export const roundExample = (amount: number, currency: string): number =>
  rounded(amount, currency, (units) => (units < 10 ? 1 : units < 100 ? 5 : stepFor(units, 2)))

/** An amount that was converted, without its decimals, and with four digits that count where it is very long. */
export const roundConverted = (amount: number, currency: string): number =>
  rounded(amount, currency, (units) => stepFor(units, 4))
