/** A rate in hundredths of a percent, as a language writes it: 810 is 8.1%. */
export function percentIn(language: string, rate: number): string {
  return new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 2 }).format(rate / 10_000)
}
