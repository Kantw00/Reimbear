import { type DistanceUnit, formatDistance, type RegionalLocale } from '@reimbear/core'
import { writeDay } from '../../../i18n/days.ts'
import { writePercent } from '../../../i18n/percent.ts'
import { readAmount, readTaxes } from '../Report/changedFields.ts'

/**
 * Writes the text of a field of a finding, such as `48.00`, as the page writes its own values. `unit` is that of the
 * trip, for a distance, whose text is in metres.
 */
export function writeRead(field: string, text: string, locale: RegionalLocale, unit: DistanceUnit = 'km'): string {
  if (field === 'spentOn' && /^\d{4}-\d{2}-\d{2}$/.test(text)) return writeDay(text, locale)
  if (field === 'country' && /^[A-Z]{2}$/.test(text)) {
    return new Intl.DisplayNames(locale, { type: 'region' }).of(text) ?? text
  }
  if (field === 'amount') return readAmount(text, null, locale)
  if (field === 'distance') return formatDistance({ metres: Number(text) }, unit, locale)
  if (field !== 'taxes') return text
  return readTaxes(text)
    .map(({ rate, amount }) => {
      const written = readAmount(amount, null, locale)
      return rate === null ? written : `${writePercent(rate, locale)} ${written}`
    })
    .join(', ')
}
