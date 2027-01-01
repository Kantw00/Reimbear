import { convert, type LimitUnit, todayIn } from '@reimbear/core'
import { exampleMeals, OFFICIAL_NIGHTS_SOURCE, officialNights } from '@reimbear/places'
import { and, asc, eq, isNull } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { category } from '../db/expense-schema.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { rateFor } from '../rates/rates.ts'
import { accountingOf } from '../settings/service.ts'
import { euroRate } from './official.ts'
import { roundExample } from './rounding.ts'
import { isSameLimit, type Sheet, type SheetLimit, storedPolicy } from './stored.ts'

// A whole policy to start from. Its amounts are examples, and nothing of it is stored.

/** In cents of the euro. Where no official amount is known, a night starts from a round number. */
const USUAL_NIGHT = 15_000
/** Common limits, in cents of the euro, for the first category of each kind. */
const LIMITS: readonly { kind: string; unit: LimitUnit; euros: number }[] = [
  { kind: 'taxi', unit: 'expense', euros: 5_000 },
  { kind: 'phone', unit: 'month', euros: 5_000 },
  { kind: 'training', unit: 'year', euros: 100_000 },
]
const SHORT = { level: 'inform', days: 7, travelClass: 'economy' } as const
const LONG = { level: 'inform', days: 30, travelClass: 'premium-economy' } as const

/**
 * What a policy could say in the country of the company, in its currency. What it has already stays: its rules for every
 * expense and its limits. Without an exchange rate there are no amounts, and the rules that need one are off.
 */
export async function examplePolicy(deps: Deps, { companyId }: Member) {
  return withCompany(deps.db, companyId, async (tx) => {
    const settings = await accountingOf(tx, deps, companyId)
    const { country, currency, timeZone } = settings
    const { sheet } = await storedPolicy(tx, companyId)
    const day = todayIn(timeZone, new Date())
    const euro = await euroRate(tx, settings)
    const fromEuros = (cents: number) => euro && roundExample(convert(cents, 'EUR', currency, euro.rate), currency)

    const { currency: from, source, splitBy, country: mealsOf, ...meals } = exampleMeals(country)
    const mealRate = from === currency ? '1' : ((await rateFor(tx, { from, to: currency, day }))?.rate ?? null)
    const fromSource = (amount: number, rate: string) => roundExample(convert(amount, from, currency, rate), currency)
    const { breakfast, lunch, dinner, day: wholeDay } = meals
    const amounts = mealRate !== null && {
      breakfast: fromSource(breakfast, mealRate),
      lunch: fromSource(lunch, mealRate),
      dinner: fromSource(dinner, mealRate),
      day: fromSource(wholeDay, mealRate),
    }
    const official = officialNights().find((night) => night.country === country && night.cityId === null)
    const elsewhere = fromEuros(official?.night ?? USUAL_NIGHT)

    const categories = await tx
      .select({ id: category.id, kind: category.kind })
      .from(category)
      .where(and(eq(category.companyId, companyId), isNull(category.archivedAt)))
      .orderBy(asc(category.position), asc(category.createdAt), asc(category.id))
    const limits = LIMITS.flatMap(({ kind, unit, euros }): SheetLimit[] => {
      const categoryId = categories.find((each) => each.kind === kind)?.id
      const amount = fromEuros(euros)
      if (categoryId === undefined || amount === null) return []
      const limit = { categoryId, unit, amount, level: 'warn' } as const
      return sheet.limits.some((each) => isSameLimit(each, limit)) ? [] : [limit]
    })

    const none = { breakfast: null, lunch: null, dinner: null, day: null }
    const rules: Sheet = {
      ...sheet,
      meals: { level: amounts ? 'warn' : null, amounts: [{ country: null, ...(amounts || none) }] },
      // Whoever invites somebody goes to a better table.
      guests: amounts
        ? { level: 'warn', amount: roundExample(2 * amounts.dinner, currency) }
        : { level: null, amount: null },
      hotels: { level: elsewhere === null ? null : 'warn' },
      hotelBooking: { level: null, days: null },
      shortFlight: SHORT,
      longFlight: LONG,
      train: { level: 'inform', travelClass: 'second' },
      limits: [...sheet.limits, ...limits],
    }
    return {
      ...{ currency, rules, nights: { elsewhere } },
      meals: amounts ? { country: mealsOf, isConverted: from !== currency, source, splitBy } : null,
      nightsFrom: official && elsewhere !== null ? OFFICIAL_NIGHTS_SOURCE : null,
    }
  })
}
