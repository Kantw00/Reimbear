import type { RegionalLocale } from '@reimbear/core'
import { writePercent } from '../../i18n/percent.ts'

/** How much of the budget for reading receipts is used when administrators are told. */
export const budgetShares = (locale: RegionalLocale) => ({
  warned: writePercent(8_000, locale),
  full: writePercent(10_000, locale),
})
