import {
  askTravelsBy,
  checkAmounts,
  checkBooking,
  type Policy,
  type PolicyAmount,
  type PolicyExpense,
  policySubjectOf,
} from '@reimbear/core'
import type { ExpensePolicy } from '../src/expenses/policy/answer.ts'
import type { SentFinding } from '../src/pages/expenses/Approvals/reports.ts'
import { type PolicySheet, policyOf } from '../src/pages/expenses/Policy/policyRoutes.ts'

// The invented policy of Acme, in Geneva, and what the server says of an expense by it. The amounts are in centimes.

export const ZURICH = 2_657_896
export const GENEVA = 2_660_646
export const NEW_YORK = 5_128_581

const NO_MEALS = { breakfast: null, lunch: null, dinner: null, day: null }

/** A company that has written a policy in which every rule is off. */
export const EMPTY_POLICY: PolicySheet = {
  ...{ isSet: true, changedOn: '2026-01-05', currency: 'CHF', from: 'Geneva', distanceUnit: 'km', team: null },
  rules: {
    meals: { level: null, amounts: [{ country: null, ...NO_MEALS }] },
    ...{ guests: { level: null, amount: null }, hotels: { level: null }, hotelBooking: { level: null, days: null } },
    shortFlight: { level: null, days: null, travelClass: null },
    longFlight: { level: null, days: null, travelClass: null },
    ...{ longFlightFromKm: 3_500, city: null, train: { level: null, travelClass: null }, limits: [], words: null },
    ...{ receipt: { level: null, above: null }, delay: { level: null, days: null }, duplicate: { level: null } },
    neverPaid: [],
  },
  ...{ nights: { elsewhere: null, places: 0 }, categories: [] },
  ask: { manager: 'Mia Keller', administrators: ['Anna Rossi'] },
}

/** The same with some rules. */
export const policyWith = (rules: Partial<PolicySheet['rules']>, more: Partial<PolicySheet> = {}): PolicySheet => ({
  ...EMPTY_POLICY,
  ...more,
  rules: { ...EMPTY_POLICY.rules, ...rules },
})

/** What everybody may spend: 20, 30 and 45 for a meal, 80 for a day, 80 for each guest, 220 a night in Zurich, 180 elsewhere. */
export const ACME_POLICY = policyWith(
  {
    meals: { level: 'warn', amounts: [{ country: null, breakfast: 2_000, lunch: 3_000, dinner: 4_500, day: 8_000 }] },
    ...{ guests: { level: 'warn', amount: 8_000 }, hotels: { level: 'warn' } },
    shortFlight: { level: 'inform', days: 7, travelClass: 'economy' },
    longFlight: { level: 'inform', days: 30, travelClass: 'economy' },
  },
  { nights: { elsewhere: 18_000, places: 1 } },
)

const night = (country: string | null, city: string | null, cityId: number | null, amount: number): PolicyAmount => ({
  ...{ country, city, cityId, amount },
  subject: 'night',
})
const NIGHTS = [night(null, null, null, 18_000), night('CH', 'Zurich', ZURICH, 22_000)]

/** What a page knows of an expense, as far as the policy asks for it. */
type Judged = Omit<PolicyExpense, 'subject' | 'category'> & {
  categoryId: string | null
  travelsBy: 'flight' | 'train' | null
  fromCity: string | null
  toCity: string | null
  bookedOn: string | null
  departsOn: string | null
}

/** The answer of the server for an expense in a category of this kind. `before` are the others that count, with their names. */
export function judgedBy(
  sheet: PolicySheet,
  expense: Judged,
  kind: string | null,
  before: readonly (PolicyExpense & { name: string })[] = [],
): ExpensePolicy | null {
  const policy: Policy = policyOf(sheet)
  const hasNights = sheet.nights.elsewhere !== null
  const all: Policy = { ...policy, amounts: [...policy.amounts, ...(hasNights ? NIGHTS : [])] }
  const self: PolicyExpense = { ...expense, category: expense.categoryId, subject: policySubjectOf(kind) }
  const amounts = checkAmounts(all, self, before).map(({ rule, level, missing, allowed, above }) => ({
    ...{ rule, level, missing, category: rule === 'limit' ? expense.categoryId : null },
    allowed: allowed.map(({ cityId: _, parts, ...limit }) => ({
      ...limit,
      parts: parts.map(({ id, ...part }) => ({
        ...{ expenseId: id, name: before.find((one) => one.id === id)?.name ?? null, ...part },
      })),
    })),
    above: above && { unit: above.allowed.unit, excess: above.excess, percent: above.percent },
  }))
  const booking = bookingOf(all, expense, kind)
  if (amounts.length === 0 && booking === null) return null
  return { currency: 'CHF', amounts, booking }
}

/** Every flight of these tests goes from Geneva to New York, once both cities are named. */
function bookingOf(policy: Policy, expense: Judged, kind: string | null): ExpensePolicy['booking'] {
  if (kind !== 'train' && kind !== 'flight') return null
  const { travelsBy, fromCity, toCity } = expense
  if (travelsBy === 'train') return null
  const isNamed = fromCity !== null && toCity !== null
  const path = isNamed
    ? { distanceKm: 6_218, fromCountry: 'CH', toCountry: 'US' }
    : { distanceKm: null, fromCountry: null, toCountry: null }
  const answer =
    travelsBy === null && kind === 'train' ? askTravelsBy(policy) : checkBooking(policy, { ...expense, ...path })
  if (answer === null) return null
  const { length: flight, ...booking } = answer
  return { ...booking, flight }
}

/** The finding of an expense above a limit, as it is kept when the expense is sent. */
export const ABOVE_IN_ZURICH: SentFinding = {
  ...{ kind: 'policy-amount', level: 'warn', otherExpenseId: null, explanation: null },
  rule: {
    ...{ kind: 'policy-amount', rule: 'hotels', unit: 'night', meal: null, max: 22_000, currency: 'CHF' },
    ...{ by: 'city', country: 'CH', isOfTeam: false, level: 'warn', category: null },
  },
  detail: {
    fields: [],
    policy: { city: 'Zurich', times: 1, limit: 22_000, counted: 25_800, excess: 3_800, percent: 17, others: 0 },
  },
}
