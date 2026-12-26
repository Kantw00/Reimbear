import { useTranslation } from '../../../i18n/index.ts'

/** Writes days and months in the language of the interface. */
export function useDates() {
  const { i18n } = useTranslation()
  const write = (value: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(i18n.language, options).format(new Date(value))
  const full = { day: 'numeric', month: 'long', year: 'numeric' } as const
  return {
    /** The day of a moment, where the person is. */
    dayOf: (moment: string) => write(moment, full),
    /** A day written YYYY-MM-DD, the same everywhere. */
    day: (day: string) => write(day, { ...full, timeZone: 'UTC' }),
    /** A month written YYYY-MM. */
    month: (month: string) => write(month, { month: 'long', year: 'numeric', timeZone: 'UTC' }),
  }
}
