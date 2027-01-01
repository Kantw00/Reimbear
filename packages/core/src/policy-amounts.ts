import { assertWhole, divideRounded } from './money.ts'
import {
  amountFor,
  type CountedAmount,
  type ExpenseFacts,
  type LimitUnit,
  limitFor,
  MEALS,
  type Meal,
  POLICY_LEVELS,
  type Policy,
  type PolicyLevel,
  type PolicyPlace,
} from './policy.ts'

/** What an expense is for the policy, by the kind of its category. */
export type PolicySubject = 'meal' | 'hotel'

/** The subject of a kind of expense, such as a category stands for. Null when the policy only has further limits. */
export function policySubjectOf(kind: string | null): PolicySubject | null {
  if (kind === 'meal' || kind === 'entertainment') return 'meal'
  return kind === 'hotel' ? 'hotel' : null
}

/**
 * An expense, as the policy looks at it. `companyAmount` is in the currency of the company, with taxes and tip, and null
 * as long as nobody entered it. `country` is that of the city, or else that of the purchase.
 *
 * `alsoPossible` are the other places that can be meant, when nobody said which one it is: somebody typed `Vienna` and paid
 * in the United States, where there is a town of that name, or the bill says `Frankfurt`, and the policy has an amount for
 * Frankfurt am Main.
 */
export type PolicyExpense = Pick<ExpenseFacts, 'meal' | 'people' | 'nights' | 'city' | 'cityId'> & {
  id: string
  subject: PolicySubject | null
  category: string | null
  spentOn: string | null
  country: string | null
  alsoPossible?: readonly PolicyPlace[]
  companyAmount: number | null
}

/** A fact without which there is no answer. It is asked for, and nothing is above a limit before. */
export type MissingFact = 'city' | 'nights' | 'meal' | 'people'

/** An expense in a sum, as it was when it was counted. */
export type SumPart = { id: string; spentOn: string | null; meal: Meal | null; amount: number }

/** What may be spent: `limit` is `amount` as many `times` as there are nights or people, and once otherwise. */
export type Allowed = CountedAmount & {
  unit: 'meal' | 'night' | LimitUnit
  /** Of a meal alone: which one. */
  meal: Meal | null
  times: number
  limit: number
  /** What was added up, also when it is below the limit, and what it comes to. The last part is the expense itself. */
  parts: SumPart[]
  counted: number
}

/** An amount above a limit, with all that leads to it. */
export type Excess = {
  allowed: Allowed
  /** What was added up. The last one is the expense itself. Only its owner may see the others. */
  parts: SumPart[]
  counted: number
  excess: number
  /** Of the limit, in whole percent. Null when the limit is zero. */
  percent: number | null
}

/**
 * The answer of one rule. With a fact that is missing, there is nothing else. `allowed` holds the limits that apply: a
 * meal has its own and that of the day. `above` is null when none is exceeded.
 */
export type AmountAnswer = {
  rule: 'meals' | 'guests' | 'hotels' | 'limit'
  level: PolicyLevel
  missing: MissingFact[]
  allowed: Allowed[]
  above: Excess | null
}

const EVERYWHERE = { country: null, city: null, cityId: null, by: 'everywhere' } as const

/**
 * What the policy says of the amount of an expense: one answer for each rule that is on and applies to it. As long as it
 * is not known how many were at the table, the rule for guests has one only where it is stricter than that for one person.
 *
 * `others` are the expenses of the same person that count before this one: those that were sent and not refused, taken
 * back, withdrawn or reversed, and those that are sent together with it and come first. Whoever calls chooses them. The
 * ones of another day, month, year or category are left out here.
 */
export function checkAmounts(
  policy: Policy,
  expense: PolicyExpense,
  others: readonly PolicyExpense[] = [],
): AmountAnswer[] {
  const before = others.filter(({ id }) => id !== expense.id)
  return [
    ...(expense.subject === 'meal' ? mealAnswers(policy, expense, before) : []),
    ...(expense.subject === 'hotel' ? hotelAnswers(policy, expense) : []),
    ...limitAnswers(policy, expense, before),
  ]
}

const missingFacts = (rule: AmountAnswer['rule'], level: PolicyLevel, missing: MissingFact[]): AmountAnswer => ({
  ...{ rule, level, missing },
  allowed: [],
  above: null,
})

function mealAnswers(policy: Policy, expense: PolicyExpense, before: readonly PolicyExpense[]): AmountAnswer[] {
  const { meal, people } = expense
  const place = placeOf(expense)
  const { level: forGuests } = policy.guests
  const guests = forGuests && amountFor(policy, 'guests', place)
  const { level } = policy.meals
  const ofDay = level && amountFor(policy, 'day', place)
  const ofMeal = level && meal && amountFor(policy, meal, place)
  const needsMeal = level !== null && meal === null && MEALS.some((each) => amountFor(policy, each, place) !== null)
  const hasLimit = ofDay !== null || ofMeal !== null || needsMeal

  if (people === null) {
    const alone = level && hasLimit ? [missingFacts('meals', level, needsMeal ? ['meal', 'people'] : ['people'])] : []
    // One question is asked once, unless the rule for guests is the stricter one: it must not be passed in silence.
    const isSaid = alone.length > 0 && isAtLeast(level, forGuests)
    return [...alone, ...(guests && forGuests && !isSaid ? [missingFacts('guests', forGuests, ['people'])] : [])]
  }
  // A meal with guests has its own limit, and counts for none of the others.
  if (people > 1) {
    if (!guests || !forGuests) return []
    return [{ rule: 'guests', level: forGuests, ...outcomeOf(allowedBy(guests, 'person', people), [expense]) }]
  }
  if (!level || !hasLimit) return []
  if (needsMeal) return [missingFacts('meals', level, ['meal'])]
  const outcomes = [
    ...(ofMeal ? [outcomeOf({ ...allowedBy(ofMeal, 'meal'), meal }, [expense])] : []),
    ...(ofDay ? [outcomeOf(allowedBy(ofDay, 'day'), [...mealsOfDay(expense, before), expense])] : []),
  ]
  // One thing is said at a time: the limit that is exceeded by more, and the one of the meal when both are by as much.
  const above = outcomes
    .map((outcome) => outcome.above)
    .reduce<Excess | null>((most, each) => ((each?.excess ?? 0) > (most?.excess ?? 0) ? each : most), null)
  return [{ rule: 'meals', level, missing: [], allowed: outcomes.flatMap(({ allowed }) => allowed), above }]
}

const isAtLeast = (one: PolicyLevel | null, other: PolicyLevel | null) =>
  other === null || (one !== null && POLICY_LEVELS.indexOf(one) >= POLICY_LEVELS.indexOf(other))

/** Only meals of which it is known that the person ate alone: with guests, or without an answer, none counts. */
const mealsOfDay = ({ spentOn }: PolicyExpense, before: readonly PolicyExpense[]) =>
  before.filter((each) => spentOn !== null && each.spentOn === spentOn && each.subject === 'meal' && each.people === 1)

function hotelAnswers(policy: Policy, expense: PolicyExpense): AmountAnswer[] {
  const { level } = policy.hotels
  const hasAmounts = [...policy.amounts, ...policy.exceptions].some(({ subject }) => subject === 'night')
  if (level === null || !hasAmounts) return []
  const missing: MissingFact[] = [
    ...(expense.city === null || expense.country === null ? (['city'] as const) : []),
    ...(expense.nights === null ? (['nights'] as const) : []),
  ]
  if (missing.length > 0) return [missingFacts('hotels', level, missing)]
  const night = nightFor(policy, expense)
  if (night === null) return []
  if (night === 'unsure') return [missingFacts('hotels', level, ['city'])]
  return [{ rule: 'hotels', level, ...outcomeOf(allowedBy(night, 'night', expense.nights ?? 1), [expense]) }]
}

/**
 * The amount for a night. When other places can be meant as well, it is the most generous one of them all, so that no
 * guess is held against anybody. Where one of them has no amount, nobody can say whether there is a limit.
 */
function nightFor(policy: Policy, expense: PolicyExpense): CountedAmount | 'unsure' | null {
  const here = amountFor(policy, 'night', placeOf(expense))
  const possible = [
    here,
    ...(expense.alsoPossible ?? [])
      // An amount that the company entered for this very town leaves no doubt about a city abroad.
      .filter(({ country }) => here?.by !== 'city' || country === expense.country)
      .map((place) => amountFor(policy, 'night', place)),
  ]
  const known = possible.filter((each) => each !== null)
  if (known.length < possible.length) return known.length === 0 ? null : 'unsure'
  return known.reduce((most, each) => (each.amount > most.amount ? each : most))
}

/** How much of `YYYY-MM-DD` two days of the same period share. */
const PERIODS = { day: 10, month: 7, year: 4 } as const

function limitAnswers(policy: Policy, expense: PolicyExpense, before: readonly PolicyExpense[]): AmountAnswer[] {
  return policy.limits.flatMap((limit): AmountAnswer[] => {
    const { level, category, unit } = limit
    if (level === null || category !== expense.category) return []
    const counted = { ...limitFor(policy, limit), ...EVERYWHERE }
    if (unit === 'person') {
      if (expense.people === null) return [missingFacts('limit', level, ['people'])]
      return [{ rule: 'limit', level, ...outcomeOf(allowedBy(counted, unit, expense.people), [expense]) }]
    }
    const inPeriod = (each: PolicyExpense) =>
      unit !== 'expense' &&
      expense.spentOn !== null &&
      each.category === category &&
      each.spentOn?.slice(0, PERIODS[unit]) === expense.spentOn.slice(0, PERIODS[unit])
    return [{ rule: 'limit', level, ...outcomeOf(allowedBy(counted, unit), [...before.filter(inPeriod), expense]) }]
  })
}

const placeOf = ({ country, city, cityId }: PolicyExpense) => ({ country, city, cityId })

type Limit = Omit<Allowed, 'parts' | 'counted'>

function allowedBy(counted: CountedAmount, unit: Allowed['unit'], times = 1): Limit {
  const limit = counted.amount * times
  assertWhole(limit, 'the limit')
  return { ...counted, unit, meal: null, times, limit }
}

/** The last of the expenses is the one that is judged. As long as it has no amount, nothing is above. */
function outcomeOf(
  limit: Limit,
  expenses: readonly PolicyExpense[],
): Pick<AmountAnswer, 'missing' | 'allowed' | 'above'> {
  const parts = expenses.flatMap(({ id, spentOn, meal, companyAmount }) =>
    companyAmount === null ? [] : [{ id, spentOn, meal, amount: companyAmount }],
  )
  const counted = parts.reduce((sum, { amount }) => sum + amount, 0)
  assertWhole(counted, 'the sum of the expenses')
  const allowed = { ...limit, parts, counted }
  const excess = counted - limit.limit
  if (excess <= 0 || expenses.at(-1)?.companyAmount == null) return { missing: [], allowed: [allowed], above: null }
  const percent = limit.limit === 0 ? null : divideRounded(BigInt(excess) * 100n, BigInt(limit.limit))
  return { missing: [], allowed: [allowed], above: { allowed, parts, counted, excess, percent } }
}
