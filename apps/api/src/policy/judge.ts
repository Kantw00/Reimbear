import {
  amountFinding,
  askTravelsBy,
  type BookingAnswer,
  bookingFinding,
  checkAmounts,
  checkBooking,
  type Policy,
  type PolicyExpense,
  type PolicyFinding,
  type PolicyPlace,
  policySubjectOf,
} from '@reimbear/core'
import { cityById, mainCountryOf } from '@reimbear/places'
import type { ReadFacts } from '@reimbear/reading'
import { and, between, eq, inArray, isNull, ne, notExists, or, type SQL, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { Tx } from '../db/client.ts'
import { category, expense, report } from '../db/expense-schema.ts'
import { canMean, cityOf, placeOf } from '../expenses/facts.ts'
import { byDay } from '../mileage/submitted.ts'
import type { Finding, FullExpense } from '../reports/shapes.ts'
import { keptAmount, type PolicyAnswers } from './answers.ts'
import { policyFor } from './stored.ts'
import { usedFacts } from './used-facts.ts'

/** What the policy says of an expense, null where no rule applies, what of it is a finding, and which facts it goes by. */
type Judged = { answers: PolicyAnswers | null; findings: Finding[]; usedFacts: (keyof ReadFacts)[] }

/**
 * `sending`: the expenses are sent now, all at once, and only what was sent counts beside them. `draft`: they are shown
 * to their owner, and what the owner has not sent yet counts too, as far as it comes before them. That can say more
 * than the sending will, and never less.
 */
export type Occasion = 'draft' | 'sending'

/** One that is in a sum, or can be. */
type Counted = PolicyExpense & { spentOn: string | null; createdAt: Date; isSent: boolean }
type Judging = { full: FullExpense; expense: Counted; kind: string | null }

/** What the policy of the company says of these expenses of one person, by their id. Null without a policy. */
export async function judgeByPolicy(
  tx: Tx,
  { companyId, currency }: { companyId: string; currency: string },
  expenses: readonly FullExpense[],
  occasion: Occasion,
): Promise<Map<string, Judged> | null> {
  const ownerId = expenses[0]?.row.ownerId
  if (ownerId === undefined) return new Map()
  if (expenses.some(({ row }) => row.ownerId !== ownerId)) throw new Error('The expenses are of several people')
  const policy = await policyFor(tx, { companyId, userId: ownerId })
  if (policy === null) return null

  const kinds = new Map(
    (
      await tx.select({ id: category.id, kind: category.kind }).from(category).where(eq(category.companyId, companyId))
    ).map(({ id, kind }) => [id, kind]),
  )
  const judging = expenses.map((full): Judging => {
    const kind = (full.row.categoryId !== null && kinds.get(full.row.categoryId)) || null
    return { full, kind, expense: countedOf(policy, full, kind) }
  })
  const others = await othersOf(tx, { companyId, ownerId, policy }, judging, occasion)
  return new Map(
    judging.map((each) => [
      each.full.row.id,
      {
        ...judgedOf(policy, currency, each, othersBefore(each.expense, others)),
        usedFacts: usedFacts(policy, each.kind, each.full),
      },
    ]),
  )
}

function countedOf(policy: Policy, full: FullExpense, kind: string | null): Counted {
  const { row, trip } = full
  const { id, categoryId, spentOn, companyAmount, createdAt, meal, people, nights } = row
  const subject = trip ? null : policySubjectOf(kind)
  const { country, city, alsoPossible } = placeOf(full)
  const open = subject === 'hotel' && row.cityId === null && city === null ? row.city : null
  return {
    ...{ id, category: categoryId, spentOn, companyAmount, createdAt, meal, people, nights, country },
    city: row.city,
    cityId: row.cityId ?? city?.id ?? null,
    alsoPossible: [
      ...alsoPossible,
      ...(open === null ? [] : citiesCalled(policy, open, [country, ...alsoPossible.map((place) => place.country)])),
    ],
    // A trip by car is no meal and no hotel, whatever its category.
    subject,
    isSent: false,
  }
}

/** The cities with an amount for a night that can be meant by a name, in countries where the list does not tell which. */
function citiesCalled(policy: Policy, name: string, countries: readonly (string | null)[]): PolicyPlace[] {
  return [...policy.amounts, ...policy.exceptions].flatMap((each) => {
    if (each.subject !== 'night' || each.city === null || each.country === null) return []
    const { country, city, cityId } = each
    // First what costs nothing: a policy can hold 2,000 cities.
    if (!countries.includes(country) && !countries.includes(mainCountryOf(country))) return []
    const listed = cityId === null ? null : cityById(cityId)
    return canMean(name, [city, ...Object.values(listed?.names ?? {})]) ? [{ country, city, cityId }] : []
  })
}

function judgedOf(
  policy: Policy,
  currency: string,
  { full, kind, expense }: Judging,
  others: Counted[],
): Omit<Judged, 'usedFacts'> {
  const { row, trip } = full
  const amounts = checkAmounts(policy, expense, others)
    // A trip by car has none of the facts, so it is asked for none.
    .filter(({ missing }) => !trip || missing.length === 0)
  const booking = trip ? null : bookingOf(policy, full, kind)
  if (amounts.length === 0 && booking === null) return { answers: null, findings: [] }
  const findings = [
    ...amounts.map((answer) => amountFinding(answer, { category: row.categoryId, city: row.city, currency })),
    booking && bookingFinding(booking, row, policy),
  ]
  return {
    answers: { currency, amounts: amounts.map((answer) => keptAmount(answer, row.categoryId)), booking },
    findings: findings.flatMap((each) => (each ? [asFinding(each)] : [])),
  }
}

const asFinding = (found: PolicyFinding): Finding => ({ ...found, otherExpenseId: null, explanation: null })

/** A category can be for flights alone, or for trains and flights together. Only the second leaves a question. */
function bookingOf(policy: Policy, { row }: FullExpense, kind: string | null): BookingAnswer | null {
  const { travelsBy, bookedOn, departsOn, spentOn, distanceKm } = row
  if (travelsBy === null && kind === 'train') return askTravelsBy(policy)
  if (travelsBy !== 'flight' && (travelsBy !== null || kind !== 'flight')) return null
  const fromCountry = cityOf({ name: row.fromCity, id: row.fromCityId })?.country ?? null
  const toCountry = cityOf({ name: row.toCity, id: row.toCityId })?.country ?? null
  return checkBooking(policy, { bookedOn, departsOn, spentOn, distanceKm, fromCountry, toCountry })
}

/** Those that can be in the sum of an expense: what was sent, and what comes before it of the rest. */
function othersBefore(expense: Counted, others: readonly Counted[]): Counted[] {
  return others.filter(
    (other) =>
      other.id !== expense.id &&
      (other.category === expense.category || (other.spentOn === expense.spentOn && other.subject === 'meal')) &&
      (other.isSent || comesBefore(other, expense)),
  )
}

function comesBefore(one: Counted, other: Counted): boolean {
  return one.spentOn !== null && other.spentOn !== null && inOrder(one, other) < 0
}

const placeInTime = ({ id, spentOn, createdAt }: Counted) => ({ expenseId: id, spentOn: spentOn ?? '', createdAt })
const inOrder = (one: Counted, other: Counted) => byDay(placeInTime(one), placeInTime(other))

type Person = { companyId: string; ownerId: string; policy: Policy }

/** What else counts for these expenses, by day and then by creation. It is read at once, and only if a sum needs it. */
async function othersOf(
  tx: Tx,
  { companyId, ownerId, policy }: Person,
  judging: readonly Judging[],
  occasion: Occasion,
): Promise<Counted[]> {
  const inPeriods = or(...periodsOf(policy, judging))
  if (!inPeriods) return []
  // Two reports of one person that are sent at the same moment would not see each other.
  if (occasion === 'sending') await lockSpending(tx, companyId, ownerId)
  const reversal = alias(expense, 'reversal')
  const rows = await tx
    .select({
      ...{ id: expense.id, category: expense.categoryId, kind: category.kind, tripOrNot: expense.kind },
      ...{ spentOn: expense.spentOn, createdAt: expense.createdAt, companyAmount: expense.companyAmount },
      ...{ meal: expense.meal, people: expense.people, state: report.state },
    })
    .from(expense)
    .leftJoin(report, and(eq(report.companyId, expense.companyId), eq(report.id, expense.reportId)))
    .leftJoin(category, and(eq(category.companyId, expense.companyId), eq(category.id, expense.categoryId)))
    .where(
      and(
        eq(expense.companyId, companyId),
        eq(expense.ownerId, ownerId),
        isNull(expense.withdrawnAt),
        ne(expense.kind, 'reversal'),
        // Of one that came back, `locked_at` stays: only the report says whether it is sent.
        occasion === 'sending' ? ne(report.state, 'draft') : undefined,
        inPeriods,
        notExists(
          tx
            .select({ id: reversal.id })
            .from(reversal)
            .where(and(eq(reversal.companyId, expense.companyId), eq(reversal.reversesId, expense.id))),
        ),
      ),
    )
  const stored = rows.map(
    ({ kind, tripOrNot, state, ...row }): Counted => ({
      ...row,
      subject: tripOrNot === 'mileage' ? null : policySubjectOf(kind),
      // A sum is for one place: that of the expense which is judged.
      ...{ country: null, city: null, cityId: null, nights: null },
      isSent: state !== null && state !== 'draft',
    }),
  )
  const together = occasion === 'sending' ? judging.map((each) => each.expense) : []
  return [...stored, ...together].sort(inOrder)
}

/** The days and the categories whose expenses are added up for these ones. */
function periodsOf(policy: Policy, judging: readonly Judging[]): SQL[] {
  const hasDay = [...policy.amounts, ...policy.exceptions].some(({ subject }) => subject === 'day')
  const mealDays = new Set<string>()
  const ofCategories = new Map<string, { from: string; to: string }>()
  for (const { expense } of judging) {
    const { spentOn, subject, people, category } = expense
    if (spentOn === null) continue
    if (policy.meals.level !== null && hasDay && subject === 'meal' && people === 1) mealDays.add(spentOn)
    for (const { level, unit, category: limited } of policy.limits) {
      if (level === null || limited !== category || unit === 'expense' || unit === 'person') continue
      const { from, to } = periodOf(unit, spentOn)
      const known = ofCategories.get(limited)
      ofCategories.set(limited, {
        from: known && known.from < from ? known.from : from,
        to: known && known.to > to ? known.to : to,
      })
    }
  }
  return [
    ...(mealDays.size === 0
      ? []
      : [and(inArray(expense.spentOn, [...mealDays]), inArray(category.kind, ['meal', 'entertainment']))]),
    ...[...ofCategories].map(([id, { from, to }]) =>
      and(eq(expense.categoryId, id), between(expense.spentOn, from, to)),
    ),
  ].flatMap((each) => each ?? [])
}

function periodOf(unit: 'day' | 'month' | 'year', day: string): { from: string; to: string } {
  if (unit === 'day') return { from: day, to: day }
  const year = day.slice(0, 4)
  if (unit === 'year') return { from: `${year}-01-01`, to: `${year}-12-31` }
  const month = Number(day.slice(5, 7))
  // The day before the first one of the next month.
  const last = new Date(Date.UTC(Number(year), month, 0)).getUTCDate()
  return { from: `${day.slice(0, 7)}-01`, to: `${day.slice(0, 7)}-${last}` }
}

/**
 * Makes the other submissions of this person wait until the transaction ends, after the locks of the reports, the
 * expenses, the vehicles and the files. What they sent is then seen by the next query.
 */
async function lockSpending(tx: Tx, companyId: string, ownerId: string): Promise<void> {
  const name = `reimbear.spending:${companyId}:${ownerId}`
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${name}, 0))`)
}
