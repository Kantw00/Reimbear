import { type Distance, formatAmount, formatDistance, unitOf } from '@reimbear/core'
import { writeDay, writeDays } from '../../../i18n/days.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { writePercent } from '../../../i18n/percent.ts'
import type { LooseExpense } from './reportData.ts'

/** How many people are named where a sentence says who has something. */
const NAMED = 2

/** Amounts, days and names as this page writes them, as the locale of the company does. */
export function useWords() {
  const { t } = useTranslation()
  const locale = useLocale()
  const dayOf = (at: string) => writeDay(at, locale, { year: 'unless-this-one' })

  return {
    money: (amount: number, currency: string) => formatAmount(amount, currency, locale),

    /** A day of the calendar, such as `2026-03-10`, or the day of a moment, where the person is. */
    dayOf,

    /** The same, with the time when it was today. */
    momentOf(moment: string): string {
      const at = new Date(moment)
      const isToday = at.toDateString() === new Date().toDateString()
      return isToday
        ? new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(at)
        : dayOf(moment)
    },

    /** The days that a report covers, or null while none of its expenses has a date. */
    period(dates: readonly (string | null)[]): string | null {
      const days = dates.filter((date) => date !== null).sort()
      const [first, last] = [days[0], days.at(-1)]
      if (first === undefined || last === undefined) return null
      return writeDays(first, last, locale)
    },

    /** The people who have something: the first ones by name, and how many more. */
    people(names: readonly string[]): string {
      const more = names.length - NAMED
      const shown = more > 1 ? [...names.slice(0, NAMED), t('reports.others', { count: more })] : names
      return new Intl.ListFormat(locale, { type: 'conjunction' }).format(shown)
    },

    list: (items: readonly string[]) => new Intl.ListFormat(locale, { type: 'unit' }).format(items),

    country(code: string): string {
      return new Intl.DisplayNames(locale, { type: 'region', fallback: 'code' }).of(code) ?? code
    },

    /** A rate in hundredths of a percent. */
    percent: (rate: number) => writePercent(rate, locale),

    /** How far a trip goes, or what was measured of it, in metres: each in the unit that the trip has. */
    distance: (trip: Distance, metres?: number) =>
      formatDistance(metres === undefined ? trip : { metres }, unitOf(trip), locale),

    /** What an expense is called: where a trip goes, or the merchant, in letters that everyone reads. */
    nameOf({ trip, merchant, merchantLatin }: Pick<LooseExpense, 'trip' | 'merchant' | 'merchantLatin'>): string {
      return trip ? `${trip.from} – ${trip.to}` : (merchantLatin ?? merchant ?? t('reports.unnamed'))
    },
  }
}

export type Words = ReturnType<typeof useWords>
