import type { RegionalLocale } from '@reimbear/core'

type Writing = {
  /** Where days of this year speak for themselves, their year can be left out. */
  year?: 'always' | 'unless-this-one'
  /** The short form is for the columns of a table. */
  month?: 'long' | 'short'
  /** Where a moment is seen from, when it is not where the person is. */
  timeZone?: string | undefined
}

/**
 * Writes a day of the calendar, `YYYY-MM-DD`, which is the same everywhere, or the day of a moment: with the name of
 * its month, in the order of the locale.
 */
export function writeDay(
  at: string,
  locale: RegionalLocale,
  { year = 'always', month = 'long', timeZone }: Writing = {},
): string {
  const date = new Date(at)
  const isCalendarDay = at.length === 'YYYY-MM-DD'.length
  const zone = isCalendarDay ? { timeZone: 'UTC' } : timeZone === undefined ? {} : { timeZone }
  const write = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...options, ...zone }).format(date)
  const yearOf = isCalendarDay ? at.slice(0, 4) : write({ year: 'numeric' })
  return write({ day: 'numeric', month, ...(showsYear(yearOf, year) && { year: 'numeric' }) })
}

/**
 * Writes the days from the first to the last, `YYYY-MM-DD`, or one day when they are the same. What both have in common
 * is written once. The form is ours: that of the runtimes differs from one to another.
 */
export function writeDays(
  first: string,
  last: string,
  locale: RegionalLocale,
  { year = 'always', month = 'long' }: Omit<Writing, 'timeZone'> = {},
): string {
  if (first === last) return writeDay(last, locale, { year, month })
  // Two years are both written, also when one of them is this one.
  if (first.slice(0, 4) !== last.slice(0, 4))
    return `${writeDay(first, locale, { month })} – ${writeDay(last, locale, { month })}`

  const firstParts = partsOf(first, locale, { day: 'numeric', month })
  if (first.slice(0, 7) !== last.slice(0, 7))
    return `${firstParts.map(({ value }) => value).join('')} – ${writeDay(last, locale, { year, month })}`

  // In one month both numbers stand where the last day has its own, before the name of the month or behind it, each with
  // the point that some languages have after it: `5.–9. September`.
  const from = firstParts.find(({ type }) => type === 'day')?.value
  return partsOf(last, locale, { day: 'numeric', month, ...(showsYear(last.slice(0, 4), year) && { year: 'numeric' }) })
    .map(({ type, value }, index, parts) => {
      if (type !== 'day') return value
      return `${from}${parts[index + 1]?.value.startsWith('.') ? '.' : ''}–${value}`
    })
    .join('')
}

/** The parts of a day of the calendar, in the order of the locale. */
const partsOf = (day: string, locale: RegionalLocale, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).formatToParts(new Date(day))

const showsYear = (year: string, writing: Writing['year']) =>
  writing === 'always' || year !== String(new Date().getFullYear())

/** Writes the month of a day of the calendar, with its year. */
export const writeMonth = (day: string, locale: RegionalLocale): string =>
  partsOf(day, locale, { month: 'long', year: 'numeric' })
    .map(({ value }) => value)
    .join('')

/**
 * Writes what an official rate of exchange counts for: a day for one of the European Central Bank, and a month for one
 * of the European Commission.
 */
export const writeRateDay = (
  { source, day }: { source: string | null; day: string },
  locale: RegionalLocale,
  writing?: Writing,
): string => (source === 'ec-monthly' ? writeMonth(day, locale) : writeDay(day, locale, writing))
