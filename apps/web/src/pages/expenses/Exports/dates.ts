import { writeDay } from '../../../i18n/days.ts'
import { useLocale } from '../../../i18n/index.ts'

/** Writes days and months as the locale of the company does. */
export function useDates() {
  const locale = useLocale()
  return {
    /** The day of a moment, where the person is, or a day written YYYY-MM-DD, the same everywhere. */
    day: (at: string) => writeDay(at, locale),
    /** A month written YYYY-MM. */
    month: (month: string) =>
      new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(month)),
  }
}
