import type { ExpenseFacts, FlightLength, LimitUnit, Meal, Policy } from './policy.ts'
import type { AmountAnswer, Excess } from './policy-amounts.ts'
import type { BookingAnswer } from './policy-booking.ts'
import type { Level } from './rules.ts'

/** The rule behind a finding, as it was. It outlives the texts of the expense, so it never names a city. */
export type PolicyRule =
  | {
      kind: 'policy-amount'
      rule: AmountAnswer['rule']
      /** The category of a further limit. */
      category: string | null
      unit: 'meal' | 'night' | LimitUnit
      meal: Meal | null
      max: number
      currency: string
      by: 'city' | 'country' | 'everywhere'
      country: string | null
      isOfTeam: boolean
      level: Level
    }
  | { kind: 'policy-booking'; flight: FlightLength; days: number; longFromKm: number; level: Level }

/** What was compared. The erasure empties it. */
export type PolicyDetail =
  | {
      city: string | null
      times: number
      limit: number
      counted: number
      excess: number
      percent: number | null
      /** How many other expenses are in the sum. Which ones is told to nobody but their owner. */
      others: number
    }
  | {
      from: string | null
      to: string | null
      distanceKm: number | null
      bookedOn: string
      departsOn: string
      days: number
    }

/** `fields` is that of the findings of a reading, which every client expects in a detail. */
export type PolicyFinding = {
  kind: PolicyRule['kind']
  level: Level
  rule: PolicyRule
  detail: { fields: []; policy: PolicyDetail }
}

/** What stays with an expense above a limit. A rule that only informs leaves nothing. */
export function amountFinding(
  { rule, level, above }: AmountAnswer,
  { category, city, currency }: { category: string | null; city: string | null; currency: string },
): PolicyFinding | null {
  if (above === null || level === 'inform') return null
  const { allowed, parts, counted, excess, percent }: Excess = above
  const { unit, meal, amount: max, by, country, isOfTeam, times, limit } = allowed
  const kind = 'policy-amount' as const
  return {
    ...{ kind, level },
    rule: {
      ...{ kind, rule, unit, meal, max, currency, by, country, isOfTeam, level },
      category: rule === 'limit' ? category : null,
    },
    detail: {
      fields: [],
      policy: { ...{ city, times, limit, counted, excess, percent }, others: parts.length - 1 },
    },
  }
}

/** The same for a flight that was booked too late. */
export function bookingFinding(
  { level, length, asked, days, late }: BookingAnswer,
  facts: Pick<ExpenseFacts, 'fromCity' | 'toCity' | 'distanceKm' | 'bookedOn' | 'departsOn'>,
  { longFlightFromKm: longFromKm }: Pick<Policy, 'longFlightFromKm'>,
): PolicyFinding | null {
  const { fromCity: from, toCity: to, distanceKm, bookedOn, departsOn } = facts
  if (!late || level === 'inform') return null
  if (length === null || asked === null || days === null || bookedOn === null || departsOn === null) return null
  const kind = 'policy-booking' as const
  return {
    ...{ kind, level },
    rule: { kind, flight: length, days: asked, longFromKm, level },
    detail: { fields: [], policy: { from, to, distanceKm, bookedOn, departsOn, days } },
  }
}
