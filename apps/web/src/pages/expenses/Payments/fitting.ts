import type { paths } from '@reimbear/api-types'
import { MOST_REPORTS } from '../../../api/errors.ts'

type Ready = paths['/api/payments/ready']['get']['responses'][200]['content']['application/json']
type ReadyPerson = Ready['people'][number]

/**
 * What one payment can take of what a person is owed. It is all of it, but for someone with more reports than that: they
 * get the first ones, less all that they owe back, and the others are there for the next payment.
 */
export function withinOnePayment(person: ReadyPerson): ReadyPerson {
  if (person.reports.length <= MOST_REPORTS) return person
  const owed = person.reports.filter(({ locked }) => locked)
  const paid = person.reports.filter(({ locked }) => !locked).slice(0, Math.max(0, MOST_REPORTS - owed.length))
  const reports = [...paid, ...owed]
  return { ...person, reports, total: reports.reduce((sum, { amount }) => sum + amount, 0) }
}

/** Those of these people, from the first, whose reports go together in one payment. */
export function whoFit(people: readonly ReadyPerson[]): ReadyPerson[] {
  let room = MOST_REPORTS
  return people.filter(({ reports }) => {
    if (reports.length > room) return false
    room -= reports.length
    return true
  })
}

export const isTooMuch = (people: readonly ReadyPerson[]): boolean => reportCount(people) > MOST_REPORTS

const reportCount = (people: readonly ReadyPerson[]) => people.reduce((sum, { reports }) => sum + reports.length, 0)
