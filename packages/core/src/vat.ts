import { assertWhole, divideRounded, toNumber } from './money.ts'

/** The highest rate that a company or a line can have, in hundredths of a percent. The database has the same limit. */
export const HIGHEST_TAX_RATE = 10_000

/** What was paid at one VAT rate, VAT included. The rate is in hundredths of a percent: 8.1% is 810. */
export type VatLine = { rate: number; gross: number }

/** The VAT that a gross amount contains, and the rest. The two always add up to the gross amount. */
export function vatOf(gross: number, rate: number): { vat: number; net: number } {
  assertWhole(gross, 'the gross amount')
  assertWhole(rate, 'the VAT rate')
  if (rate < 0) throw new RangeError(`A VAT rate cannot be negative: ${rate}`)
  const vat = divideRounded(BigInt(gross) * BigInt(rate), BigInt(10_000 + rate))
  return { vat, net: gross - vat }
}

/**
 * Adds the lines of each rate before it takes their VAT, so that each rate is rounded once. The sums are exact on the
 * way too: only a result that a number cannot hold is refused.
 */
export function sumVat(lines: readonly VatLine[]): {
  gross: number
  vat: number
  net: number
  byRate: { rate: number; gross: number; vat: number; net: number }[]
} {
  const grossByRate = new Map<number, bigint>()
  for (const { rate, gross } of lines) {
    assertWhole(gross, 'the gross amount')
    grossByRate.set(rate, (grossByRate.get(rate) ?? 0n) + BigInt(gross))
  }
  const byRate = [...grossByRate]
    .sort(([rateA], [rateB]) => rateB - rateA)
    .map(([rate, sum]) => {
      const gross = toNumber(sum, 'the sum of a rate')
      return { rate, gross, ...vatOf(gross, rate) }
    })
  const total = (part: 'gross' | 'vat' | 'net') =>
    toNumber(
      byRate.reduce((sum, line) => sum + BigInt(line[part]), 0n),
      'the sum',
    )
  return { gross: total('gross'), vat: total('vat'), net: total('net'), byRate }
}

/** The most lines whose rounding `vatFits` allows for. More would hide a VAT amount that was read wrongly. */
const MOST_LINES = 10

/**
 * Tells whether the VAT printed on a receipt agrees with its rate. It serves to flag a reading, never to correct it.
 *
 * Some tills round the VAT of each line and print the sum. Each line is then wrong by up to half a unit, and so is our
 * own result, which makes `(lines + 1) / 2` units at most: one unit for a single line. A receipt does not tell us how
 * its VAT was rounded, so we suppose one line for each 100 units of the gross amount (one euro or one franc), and ten
 * at most. The difference allowed therefore goes from one unit to five.
 */
export function vatFits(gross: number, vat: number, rate: number): boolean {
  assertWhole(vat, 'the VAT')
  const expected = vatOf(gross, rate).vat
  // Without VAT there is nothing to round.
  if (rate === 0) return vat === 0
  const lines = Math.min(Math.max(Math.floor(Math.abs(gross) / 100), 1), MOST_LINES)
  return Math.abs(vat - expected) <= Math.floor((lines + 1) / 2)
}
