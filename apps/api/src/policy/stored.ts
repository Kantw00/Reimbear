import {
  type AmountSubject,
  type FlightRule,
  LIMIT_UNITS,
  type LimitUnit,
  LONG_FLIGHT_KM,
  type Policy,
  type PolicyException,
  type PolicyLevel,
  type PolicyPlace,
  type TravelClass,
} from '@reimbear/core'
import { cityByName } from '@reimbear/places'
import { and, asc, eq, isNull } from 'drizzle-orm'
import type { Tx } from '../db/client.ts'
import { category, expenseRule, personSettings, policy, policyAmount, team } from '../db/expense-schema.ts'

// What is stored of the policy of a company, in the shape in which it is written and read as one sheet.

export type PolicyRow = typeof policy.$inferSelect
type AmountRow = typeof policyAmount.$inferSelect
export type RuleRow = typeof expenseRule.$inferSelect

export const MEAL_SUBJECTS = ['breakfast', 'lunch', 'dinner', 'day'] as const satisfies readonly AmountSubject[]
type MealAmounts = Record<(typeof MEAL_SUBJECTS)[number], number | null>

export type SheetLimit = { categoryId: string; unit: LimitUnit; amount: number; level: PolicyLevel | null }

/**
 * Every rule of the policy but the amounts of the hotel nights and what differs for a team. A level that is null is that
 * of a rule that is off.
 */
export type Sheet = {
  /** `amounts` starts with those for everywhere, whose country is null. */
  meals: { level: PolicyLevel | null; amounts: ({ country: string | null } & MealAmounts)[] }
  guests: { level: PolicyLevel | null; amount: number | null }
  hotels: { level: PolicyLevel | null }
  hotelBooking: Policy['hotelBooking']
  shortFlight: FlightRule
  longFlight: FlightRule
  longFlightFromKm: number
  /** Where the company is. */
  city: { country: string; city: string; cityId: number | null } | null
  train: Policy['train']
  limits: SheetLimit[]
  receipt: { level: PolicyLevel | null; above: number | null }
  delay: { level: PolicyLevel | null; days: number | null }
  duplicate: { level: PolicyLevel | null }
  neverPaid: string[]
  words: string | null
}

/** An amount for a night. Everywhere else is the one without a country. */
export type StoredPlace = PolicyPlace & { id: string; amount: number }

/** What a team has in place of the general rule. What its subject does not need is null. */
export type StoredException = PolicyPlace & {
  id: string
  teamId: string
  subject: PolicyException['subject']
  categoryId: string | null
  unit: LimitUnit | null
  amount: number | null
  travelClass: TravelClass | null
}

export type StoredPolicy = {
  /** Null: the company has no policy yet. The rules of `expenseRule` are in the sheet all the same. */
  row: PolicyRow | null
  /** Rises with every change of the sheet, also with those of `expenseRule` before there is a policy. Zero: none yet. */
  version: number
  sheet: Sheet
  /** Everywhere else first, then by country, each country before its cities. */
  places: StoredPlace[]
  exceptions: StoredException[]
}

const NO_POLICY = {
  ...{ mealsLevel: null, guestsLevel: null, hotelsLevel: null, hotelBookingLevel: null, hotelBookingDays: null },
  ...{ shortFlightLevel: null, shortFlightDays: null, shortFlightClass: null },
  ...{ longFlightLevel: null, longFlightDays: null, longFlightClass: null, longFlightFromKm: LONG_FLIGHT_KM },
  ...{ trainLevel: null, trainClass: null, city: null, cityCountry: null, cityId: null },
  ...{ neverPaid: [], words: null, receiptLevel: null, receiptAbove: null, delayLevel: null, delayDays: null },
  duplicateLevel: null,
} satisfies Omit<PolicyRow, 'companyId' | 'isSet' | 'version' | 'changedAt'>

/** Reads the whole policy. The settings of the company have to be there, which `accountingOf` and `changeSettings` see to. */
export async function storedPolicy(tx: Tx, companyId: string): Promise<StoredPolicy> {
  const [found] = await tx.select().from(policy).where(eq(policy.companyId, companyId))
  const row = found?.isSet ? found : null
  const amounts = await tx
    .select()
    .from(policyAmount)
    .where(eq(policyAmount.companyId, companyId))
    .orderBy(asc(policyAmount.createdAt), asc(policyAmount.id))
  const rules = await tx.select().from(expenseRule).where(eq(expenseRule.companyId, companyId))
  const categories = await tx
    .select({ id: category.id })
    .from(category)
    .where(eq(category.companyId, companyId))
    .orderBy(asc(category.position), asc(category.createdAt), asc(category.id))
  const general = amounts.filter(({ teamId }) => teamId === null)
  return {
    row,
    version: found?.version ?? 0,
    sheet: sheetOf(row ?? NO_POLICY, general, rules, categories),
    places: general
      .flatMap(({ id, subject, country, city, cityId, amount }) =>
        subject === 'night' && amount !== null ? [{ id, country, city, cityId, amount }] : [],
      )
      .toSorted(byPlace),
    exceptions: amounts.flatMap(exceptionOf),
  }
}

/** Compares as bytes, so that the order is the same on every server. */
const byText = (one: string | null, other: string | null) =>
  one === other ? 0 : one === null || (other !== null && one < other) ? -1 : 1
const byPlace = (one: PolicyPlace, other: PolicyPlace) =>
  byText(one.country, other.country) || byText(one.city, other.city)

export function exceptionOf(row: AmountRow): StoredException[] {
  const { id, teamId, subject, country, city, cityId, categoryId, unit, amount, travelClass } = row
  return teamId === null ? [] : [{ id, teamId, subject, country, city, cityId, categoryId, unit, amount, travelClass }]
}

function sheetOf(
  row: typeof NO_POLICY | PolicyRow,
  general: readonly AmountRow[],
  rules: readonly RuleRow[],
  categories: readonly { id: string }[],
): Sheet {
  const ruleOf = (kind: RuleRow['kind']) => rules.find((rule) => rule.kind === kind)
  const [receipt, delay, duplicate] = [ruleOf('receipt-required'), ruleOf('max-delay'), ruleOf('duplicate')]
  const { city, cityCountry: country, cityId } = row
  return arranged(
    {
      meals: { level: row.mealsLevel, amounts: mealsOf(general) },
      guests: { level: row.guestsLevel, amount: general.find(({ subject }) => subject === 'guests')?.amount ?? null },
      hotels: { level: row.hotelsLevel },
      hotelBooking: { level: row.hotelBookingLevel, days: row.hotelBookingDays },
      shortFlight: { level: row.shortFlightLevel, days: row.shortFlightDays, travelClass: row.shortFlightClass },
      longFlight: { level: row.longFlightLevel, days: row.longFlightDays, travelClass: row.longFlightClass },
      longFlightFromKm: row.longFlightFromKm,
      city: city === null || country === null ? null : { country, city, cityId },
      train: { level: row.trainLevel, travelClass: row.trainClass },
      limits: limitsOf(general, rules),
      receipt: receipt
        ? { level: receipt.level, above: receipt.amount }
        : { level: row.receiptLevel, above: row.receiptAbove },
      delay: delay ? { level: delay.level, days: delay.days } : { level: row.delayLevel, days: row.delayDays },
      duplicate: { level: duplicate ? duplicate.level : row.duplicateLevel },
      neverPaid: row.neverPaid,
      words: row.words,
    },
    categories,
  )
}

function mealsOf(general: readonly AmountRow[]): Sheet['meals']['amounts'] {
  const countries = new Set(general.map(({ country }) => country))
  return [...countries.add(null)].map((country) => {
    const of = (meal: (typeof MEAL_SUBJECTS)[number]) =>
      general.find((each) => each.subject === meal && each.country === country)?.amount ?? null
    return { country, breakfast: of('breakfast'), lunch: of('lunch'), dinner: of('dinner'), day: of('day') }
  })
}

/** The limits of both tables. One for an expense that warns or blocks is a rule of its own, and goes before the other. */
function limitsOf(general: readonly AmountRow[], rules: readonly RuleRow[]): SheetLimit[] {
  const ofRules = rules.flatMap(({ categoryId, amount, level }) =>
    categoryId === null || amount === null ? [] : [{ categoryId, unit: 'expense' as const, amount, level }],
  )
  const ofPolicy = general.flatMap(({ categoryId, unit, amount, level }) =>
    categoryId === null || unit === null || amount === null ? [] : [{ categoryId, unit, amount, level }],
  )
  return [...ofRules, ...ofPolicy.filter((each) => !ofRules.some((rule) => isSameLimit(rule, each)))]
}

type LimitKey = Pick<SheetLimit, 'categoryId' | 'unit'>
export const isSameLimit = (one: LimitKey, other: { categoryId: string | null; unit: LimitUnit | null }): boolean =>
  one.categoryId === other.categoryId && one.unit === other.unit

/** The sheet in the order in which it is always given, so that two that say the same are equal. */
export function arranged(sheet: Sheet, categories: readonly { id: string }[]): Sheet {
  const places = new Map(categories.map(({ id }, index) => [id, index]))
  const placeOf = ({ categoryId, unit }: SheetLimit) =>
    (places.get(categoryId) ?? 0) * LIMIT_UNITS.length + LIMIT_UNITS.indexOf(unit)
  const { level, amounts } = sheet.meals
  const nothing = { country: null, breakfast: null, lunch: null, dinner: null, day: null }
  const abroad = amounts.filter((each) => each.country !== null && MEAL_SUBJECTS.some((meal) => each[meal] !== null))
  return {
    ...sheet,
    meals: {
      level,
      amounts: [
        amounts.find(({ country }) => country === null) ?? nothing,
        ...abroad.toSorted((one, other) => byText(one.country, other.country)),
      ],
    },
    limits: sheet.limits.toSorted((one, other) => placeOf(one) - placeOf(other)),
  }
}

/** The team of a person, unless it is archived. */
export async function teamOf(
  tx: Tx,
  { companyId, userId }: { companyId: string; userId: string },
): Promise<{ id: string; name: string } | null> {
  const [found] = await tx
    .select({ id: team.id, name: team.name })
    .from(personSettings)
    .innerJoin(team, and(eq(team.companyId, personSettings.companyId), eq(team.id, personSettings.teamId)))
    .where(and(eq(personSettings.companyId, companyId), eq(personSettings.userId, userId), isNull(team.archivedAt)))
  return found ?? null
}

/**
 * The policy as it counts for a person now, with what their team has in place of it, for the functions of
 * `@reimbear/core`. Null when the company has none. Its limits include those of `expenseRule`, which are checked there
 * too: whoever judges an expense by both says each only once.
 */
export async function policyFor(tx: Tx, person: { companyId: string; userId: string }): Promise<Policy | null> {
  // Most expenses are of companies without one, which then costs a single query.
  const isOfCompany = and(eq(policy.companyId, person.companyId), eq(policy.isSet, true))
  if ((await tx.$count(policy, isOfCompany)) === 0) return null
  return countedPolicy(await storedPolicy(tx, person.companyId), await teamOf(tx, person))
}

/** The same from what was read already. */
export function countedPolicy(
  { row, sheet, places, exceptions }: StoredPolicy,
  own: { id: string } | null,
): Policy | null {
  if (row === null) return null
  const { hotels, hotelBooking, shortFlight, longFlight, longFlightFromKm, train } = sheet
  const everywhere = { country: null, city: null, cityId: null }
  return {
    ...{ hotels, hotelBooking, shortFlight, longFlight, longFlightFromKm, train },
    meals: { level: sheet.meals.level },
    guests: { level: sheet.guests.level },
    amounts: [
      ...sheet.meals.amounts.flatMap(({ country, ...amounts }) =>
        MEAL_SUBJECTS.flatMap((subject) => {
          const amount = amounts[subject]
          return amount === null ? [] : [{ ...everywhere, country, subject, amount }]
        }),
      ),
      ...(sheet.guests.amount === null
        ? []
        : [{ ...everywhere, subject: 'guests' as const, amount: sheet.guests.amount }]),
      ...withNumbers(places).map(({ id: _, ...place }) => ({ ...place, subject: 'night' as const })),
    ],
    limits: sheet.limits.map(({ categoryId, ...limit }) => ({ ...limit, category: categoryId })),
    exceptions:
      own === null ? [] : withNumbers(exceptions.filter(({ teamId }) => teamId === own.id)).flatMap(countedOf),
  }
}

/**
 * Gives each city that was typed its number in the list of cities, when its name leaves no doubt: "Genève" is then
 * Geneva, in whichever language somebody asks for it. A city that was chosen from the list goes before a typed one.
 */
function withNumbers<Place extends PolicyPlace>(places: readonly Place[]): Place[] {
  const taken = new Set(places.flatMap(({ cityId }) => cityId ?? []))
  return places.map((place) => {
    if (place.city === null || place.cityId !== null) return place
    const cityId = cityByName(place.city, place.country)?.id
    if (cityId === undefined || taken.has(cityId)) return place
    taken.add(cityId)
    return { ...place, cityId }
  })
}

function countedOf(stored: StoredException): PolicyException[] {
  const { subject, country, city, cityId, categoryId: category, unit, amount, travelClass } = stored
  if (subject === 'short-flight' || subject === 'long-flight') {
    return travelClass === null ? [] : [{ subject, travelClass }]
  }
  if (amount === null) return []
  if (subject !== 'limit') return [{ subject, country, city, cityId, amount }]
  return category === null || unit === null ? [] : [{ subject, category, unit, amount }]
}
