import { dateLocale } from '../../../i18n/dates.ts'
import { useTranslation } from '../../../i18n/index.ts'

export type Day = 'today' | 'yesterday' | 'earlier'

/** On which day something happened, as the person who reads it counts days. */
export function dayOf(moment: string, now = new Date()): Day {
  const at = new Date(moment)
  if (at.toDateString() === now.toDateString()) return 'today'
  const before = new Date(now)
  before.setDate(now.getDate() - 1)
  return at.toDateString() === before.toDateString() ? 'yesterday' : 'earlier'
}

/** Gives the function that writes when something happened: the time, or the day once it is not today. */
export function useWhen(): (moment: string) => string {
  const { t, i18n } = useTranslation()
  const write = (moment: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(dateLocale(i18n.language), options).format(new Date(moment))
  return (moment) => {
    const day = dayOf(moment)
    if (day === 'earlier') return write(moment, { day: 'numeric', month: 'long' })
    // The clock of 24 hours, as in all the countries that Reimbear is made for.
    const time = write(moment, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    return day === 'today' ? time : t('notices.list.yesterdayAt', { time })
  }
}
