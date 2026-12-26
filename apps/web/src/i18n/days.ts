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
  const isThisYear = yearOf === String(new Date().getFullYear())
  return write({ day: 'numeric', month, ...((year === 'always' || !isThisYear) && { year: 'numeric' }) })
}

/**
 * Writes the days from the first to the last, `YYYY-MM-DD`, or one day when they are the same. What both have in common
 * is written once. The form is ours: that of the runtimes differs from one to another, and can begin with the month.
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

  const parts = new Intl.DateTimeFormat(locale, { day: 'numeric', month, timeZone: 'UTC' }).formatToParts(
    new Date(first),
  )
  const isSameMonth = first.slice(0, 7) === last.slice(0, 7)
  // Of the first day, only the number and the point that some languages have after it: `5.–9. September`.
  const shown = isSameMonth
    ? parts.slice(
        0,
        parts.findIndex(({ type }) => type === 'month'),
      )
    : parts
  const from = shown
    .map(({ value }) => value)
    .join('')
    .trim()
  return `${from}${isSameMonth ? '–' : ' – '}${writeDay(last, locale, { year, month })}`
}
