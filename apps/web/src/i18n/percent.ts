import { formatNumber, type RegionalLocale } from '@reimbear/core'

/** Writes a rate or a share in hundredths of a percent: 810 is `8.1%`. */
export function writePercent(hundredths: number, locale: RegionalLocale): string {
  return formatNumber(hundredths / 10_000, locale, { style: 'percent', maximumFractionDigits: 2 })
}
