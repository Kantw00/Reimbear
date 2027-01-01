const DAY_MS = 86_400_000

/** The number of a calendar day, so that two days can be subtracted whatever the time zone and the season. */
export function dayNumber(date: string): number {
  const time = Date.parse(`${date}T00:00:00Z`)
  // A day that does not exist, such as 30 February, is moved to the next month instead of being refused.
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== date) {
    throw new RangeError(`Not a date written as YYYY-MM-DD: ${JSON.stringify(date)}`)
  }
  return time / DAY_MS
}

/** The day with this number, written YYYY-MM-DD. */
export const dayOf = (number: number): string => new Date(number * DAY_MS).toISOString().slice(0, 10)
