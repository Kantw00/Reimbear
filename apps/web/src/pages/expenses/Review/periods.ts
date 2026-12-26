import type { RegionalLocale } from '@reimbear/core'
/** The days of a period, both included, as `YYYY-MM-DD`. */
export type Period = { id: string; from: string; to: string }

const pad = (value: number) => String(value).padStart(2, '0')
const LAST_DAYS = [31, 30, 30, 31]

const yearOf = (year: number): Period => ({ id: String(year), from: `${year}-01-01`, to: `${year}-12-31` })

function quarterOf(year: number, index: number): Period {
  const first = index * 3 + 1
  return {
    id: `${year}-q${index + 1}`,
    from: `${year}-${pad(first)}-01`,
    to: `${year}-${pad(first + 2)}-${LAST_DAYS[index]}`,
  }
}

/** This year and the last one, then their quarters up to today, the latest first. */
export function periodsUntil(today: Date): Period[] {
  const year = today.getFullYear()
  const started = Math.floor(today.getMonth() / 3) + 1
  const quarters = [
    ...Array.from({ length: started }, (_, index) => quarterOf(year, index)).reverse(),
    ...[3, 2, 1, 0].map((index) => quarterOf(year - 1, index)),
  ]
  return [yearOf(year), yearOf(year - 1), ...quarters]
}

export function writePeriod({ id, from, to }: Period, locale: RegionalLocale): string {
  if (!id.includes('-')) return id
  const months = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' })
  // Some browsers put a thin space around the dash, others a usual one.
  return months.formatRange(new Date(`${from}T00:00:00Z`), new Date(`${to}T00:00:00Z`)).replace(/\s/g, ' ')
}
