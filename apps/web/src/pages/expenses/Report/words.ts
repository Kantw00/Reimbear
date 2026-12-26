import { formatAmount } from '@reimbear/core'
import { useTranslation } from '../../../i18n/index.ts'
import type { LooseExpense } from './reportData.ts'

/** How many people are named where a sentence says who has something. */
const NAMED = 2

/** Amounts, days and names as this page writes them, in the language of the interface. */
export function useWords() {
  const { t, i18n } = useTranslation()
  // The day before the month, as the rest of the app and most of the countries we serve write it.
  const language = i18n.language === 'en' ? 'en-GB' : i18n.language

  function dayFormat(year: number, options: Intl.DateTimeFormatOptions = {}) {
    const isThisYear = year === new Date().getFullYear()
    return new Intl.DateTimeFormat(language, {
      day: 'numeric',
      month: 'long',
      ...(!isThisYear && { year: 'numeric' }),
      ...options,
    })
  }

  return {
    money: (amount: number, currency: string) => formatAmount(amount, currency, i18n.language),

    /** A day of the calendar, such as `2026-03-10`. */
    day(date: string): string {
      const at = new Date(`${date}T00:00:00Z`)
      return dayFormat(at.getUTCFullYear(), { timeZone: 'UTC' }).format(at)
    },

    /** The same in little room, such as the line of a list. */
    shortDay(date: string): string {
      const at = new Date(`${date}T00:00:00Z`)
      return dayFormat(at.getUTCFullYear(), { month: 'short', timeZone: 'UTC' }).format(at)
    },

    /** The day of a moment, where the person is. */
    dayOf(moment: string): string {
      const at = new Date(moment)
      return dayFormat(at.getFullYear()).format(at)
    },

    /** The same, with the time when it was today. */
    momentOf(moment: string): string {
      const at = new Date(moment)
      const isToday = at.toDateString() === new Date().toDateString()
      return isToday
        ? new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit' }).format(at)
        : dayFormat(at.getFullYear()).format(at)
    },

    /** The days that a report covers, or null while none of its expenses has a date. */
    period(dates: readonly (string | null)[]): string | null {
      const days = dates.filter((date) => date !== null).sort()
      const [first, last] = [days[0], days.at(-1)]
      if (first === undefined || last === undefined) return null
      const [from, to] = [new Date(`${first}T00:00:00Z`), new Date(`${last}T00:00:00Z`)]
      return new Intl.DateTimeFormat(language, {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      }).formatRange(from, to)
    },

    /** The people who have something: the first ones by name, and how many more. */
    people(names: readonly string[]): string {
      const more = names.length - NAMED
      const shown = more > 1 ? [...names.slice(0, NAMED), t('reports.others', { count: more })] : names
      return new Intl.ListFormat(language, { type: 'conjunction' }).format(shown)
    },

    list: (items: readonly string[]) => new Intl.ListFormat(language, { type: 'unit' }).format(items),

    country(code: string): string {
      return new Intl.DisplayNames(language, { type: 'region', fallback: 'code' }).of(code) ?? code
    },

    /** A rate in hundredths of a percent. */
    percent: (rate: number) =>
      new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 2 }).format(rate / 10_000),

    kilometres: (metres: number) =>
      new Intl.NumberFormat(language, { style: 'unit', unit: 'kilometer', maximumFractionDigits: 3 }).format(
        metres / 1000,
      ),

    /** What an expense is called: where a trip goes, or the merchant, in letters that everyone reads. */
    nameOf({ trip, merchant, merchantLatin }: Pick<LooseExpense, 'trip' | 'merchant' | 'merchantLatin'>): string {
      return trip ? `${trip.from} – ${trip.to}` : (merchantLatin ?? merchant ?? t('reports.unnamed'))
    },
  }
}

export type Words = ReturnType<typeof useWords>
