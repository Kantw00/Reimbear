import { type AmountSubject, MEALS, type Policy, type PolicyAmount, policySubjectOf } from '@reimbear/core'
import type { ReadFacts } from '@reimbear/reading'
import type { FullExpense } from '../reports/shapes.ts'

/**
 * The facts of an expense by which a rule that warns or blocks goes, of those that a receipt can tell. What the person
 * says of the others is told to nobody: a rule that only informs leaves no trace. `kind` is that of the category.
 */
export function usedFacts(
  policy: Policy,
  kind: string | null,
  { row, trip, reading }: Pick<FullExpense, 'row' | 'trip' | 'reading'>,
): (keyof ReadFacts)[] {
  if (trip) return []
  const subject = policySubjectOf(kind)
  const isNightUsed = subject === 'hotel' && isJudged(policy.hotels) && amountsOf(policy, ['night']).length > 0
  return [
    ...(subject === 'meal' ? mealFacts(policy, row.people) : []),
    ...(isNightUsed ? (['city', 'nights'] as const) : []),
    ...journeyFacts(policy, kind, row.travelsBy, reading?.facts?.travelsBy?.value),
  ]
}

const isJudged = ({ level }: { level: string | null }) => level === 'warn' || level === 'block'

const amountsOf = ({ amounts, exceptions }: Policy, subjects: readonly AmountSubject[]) =>
  [...amounts, ...exceptions].filter((each): each is PolicyAmount =>
    (subjects as readonly string[]).includes(each.subject),
  )

/**
 * Somebody who ate alone has the amount of the meal and that of the day, a meal with guests has its own, and each can be
 * another one elsewhere. Which meal it was says nothing to the other two. As long as nobody said how many were at the
 * table, all of them can count.
 */
function mealFacts(policy: Policy, people: number | null): (keyof ReadFacts)[] {
  const isAlone = people === null || people === 1
  const ofMeal = isAlone && isJudged(policy.meals) ? amountsOf(policy, MEALS) : []
  const ofDay = isAlone && isJudged(policy.meals) ? amountsOf(policy, ['day']) : []
  const ofGuests = people !== 1 && isJudged(policy.guests) ? amountsOf(policy, ['guests']) : []
  const hasPlaces = [...ofMeal, ...ofDay, ...ofGuests].some(({ country }) => country !== null)
  return [...(ofMeal.length > 0 ? (['meal'] as const) : []), ...(hasPlaces ? (['city'] as const) : [])]
}

const OF_THE_WAY = ['fromCity', 'toCity', 'bookedOn', 'departsOn'] as const

/**
 * A flight that is called a train, or nothing at all, is no longer asked when it was booked. A category for flights
 * alone says what it was by itself.
 */
function journeyFacts(
  { shortFlight, longFlight }: Policy,
  kind: string | null,
  by: string | null,
  read: string | undefined,
): (keyof ReadFacts)[] {
  if (![shortFlight, longFlight].some((rule) => rule.days !== null && isJudged(rule))) return []
  if (by === null && kind === 'flight') return [...OF_THE_WAY]
  if (by === 'flight') return ['travelsBy', ...OF_THE_WAY]
  if (read !== 'flight') return []
  return by === null && kind === 'train' ? ['travelsBy', ...OF_THE_WAY] : ['travelsBy']
}
