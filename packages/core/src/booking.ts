import { assertWhole, divideRounded } from './money.ts'

/**
 * What the lines of an expense are worth in the accounts of the company. `amount` and the lines are in the currency of
 * the expense, `companyAmount` and the result in that of the company.
 *
 * Each line is converted with the ratio of the two amounts and rounded once. The largest line takes the difference
 * that rounding leaves, so that the lines add up to `companyAmount`. A trip can be worth nothing, and its line then too.
 */
export function bookLines(input: {
  amount: number
  companyAmount: number
  lines: readonly { gross: number; vat: number; recoveryPercent: number }[]
}): { gross: number; vat: number; recoverable: number }[] {
  const { amount, companyAmount, lines } = input
  assertWhole(amount, 'the amount')
  assertWhole(companyAmount, 'the amount in the currency of the company')
  for (const line of lines) {
    assertWhole(line.gross, 'the gross amount')
    assertWhole(line.vat, 'the VAT')
    assertPercent(line.recoveryPercent)
  }
  const total = sumOfGross(lines)
  if (total !== amount) throw new RangeError(`The lines add up to ${total}, but the amount is ${amount}`)

  if (amount === 0) {
    if (companyAmount !== 0 || lines.some(({ gross, vat }) => gross !== 0 || vat !== 0)) {
      throw new RangeError('An expense of zero is worth nothing in any line or currency')
    }
    return lines.map(() => ({ gross: 0, vat: 0, recoverable: 0 }))
  }

  // The divisor has to be positive. In a reversal, the two amounts are negative.
  const sign = amount < 0 ? -1n : 1n
  const convert = (value: number) => divideRounded(BigInt(value) * BigInt(companyAmount) * sign, BigInt(amount) * sign)
  const booked = lines.map(({ gross, vat, recoveryPercent }) => {
    const bookedVat = convert(vat)
    const recoverable = divideRounded(BigInt(bookedVat) * BigInt(recoveryPercent), 100n)
    return { gross: convert(gross), vat: bookedVat, recoverable }
  })
  return addToLine(booked, largestLine(lines), companyAmount - sumOfGross(booked))
}

/**
 * The VAT lines of a receipt that prints only its total and the tax at each rate. A rate is in hundredths of a percent.
 *
 * A printed tax is rounded, so the gross amount calculated from it is a little wrong. The largest line takes what
 * rounding can explain; anything more was paid without VAT, such as a tip, and makes a line at 0%. Returns null when
 * the taxes do not explain the total: the person then types the lines.
 */
export function linesOfTaxes(
  total: number,
  taxes: readonly { rate: number | null; amount: number }[],
): { vatRate: number; gross: number; vat: number }[] | null {
  assertWhole(total, 'the total')
  const lines: { vatRate: number; gross: number; vat: number }[] = []
  let explained = 0
  for (const { rate, amount } of taxes) {
    assertWhole(amount, 'the tax')
    if (rate === null) return null
    assertWhole(rate, 'the VAT rate')
    if (rate < 0) throw new RangeError(`A VAT rate cannot be negative: ${rate}`)
    if (amount !== 0 && (rate === 0 || Math.sign(amount) !== Math.sign(total))) return null
    // Nothing can be calculated from a rate of 0%. What was paid at it is in the rest of the total.
    if (rate === 0) continue
    lines.push({
      vatRate: rate,
      gross: divideRounded(BigInt(amount) * BigInt(10_000 + rate), BigInt(rate)),
      vat: amount,
    })
    // The tax is wrong by up to half a unit, and the gross amount by as much times the ratio between the two.
    explained += Math.ceil((10_000 + rate) / (2 * rate))
  }

  const missing = total - sumOfGross(lines)
  if (Math.abs(missing) > explained) {
    if (Math.sign(missing) !== Math.sign(total)) return null
    return withoutEmpty([...lines, { vatRate: 0, gross: missing, vat: 0 }])
  }
  const adjusted = addToLine(lines, largestLine(lines), missing)
  // On a receipt of a few cents, rounding can explain more than the line that takes it is worth. No purchase is smaller
  // than its own tax.
  if (adjusted.some(({ gross, vat }) => Math.sign(total) * (gross - vat) < 0)) return null
  return withoutEmpty(adjusted)
}

function assertPercent(percent: number): void {
  assertWhole(percent, 'the percentage of VAT recovered')
  if (percent < 0 || percent > 100) throw new RangeError(`Not a percentage of VAT recovered: ${percent}`)
}

function sumOfGross(lines: readonly { gross: number }[]): number {
  const sum = lines.reduce((total, { gross }) => total + gross, 0)
  assertWhole(sum, 'the sum of the lines')
  return sum
}

/** The position of the line with the largest gross amount, whatever its sign: the first one if several are equal. */
function largestLine(lines: readonly { gross: number }[]): number {
  const sizes = lines.map(({ gross }) => Math.abs(gross))
  return sizes.indexOf(Math.max(...sizes))
}

function addToLine<Line extends { gross: number }>(
  lines: readonly Line[],
  position: number,
  difference: number,
): Line[] {
  return lines.map((line, index) => (index === position ? { ...line, gross: line.gross + difference } : line))
}

/** Some tills print every rate they know, with a tax of zero where nothing was bought. */
function withoutEmpty<Line extends { gross: number }>(lines: readonly Line[]): Line[] {
  return lines.filter(({ gross }) => gross !== 0)
}
