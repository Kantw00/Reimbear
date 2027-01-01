import type { PolicyLevel } from '@reimbear/core'
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import type { Member } from '../auth/guard.ts'
import { versionGuard } from '../business/ids.ts'
import type { Tx } from '../db/client.ts'
import { category, expenseRule, policy, policyAmount } from '../db/expense-schema.ts'
import { recordSettingChange } from '../db/setting-changes.ts'
import type { Deps } from '../deps.ts'
import { noteOf } from '../mileage/texts.ts'
import { changeSettings, differences, tellApprovalRulesChanged } from '../settings/change.ts'
import { lineOf } from '../settings/schemas.ts'
import { blockingRules, dropLimitExceptions } from './changed.ts'
import { isAmount, nameOf, readPlaces, refuseAny, requireCountries } from './inputs.ts'
import { arranged, isSameLimit, MEAL_SUBJECTS, type RuleRow, type Sheet, storedPolicy } from './stored.ts'

export const NEVER_PAID_LENGTH = 200

/** The sheet as it is sent: the amount of a limit can still be missing, which is refused by its category. */
export type SentSheet = Omit<Sheet, 'limits'> & {
  limits: (Omit<Sheet['limits'][number], 'amount'> & { amount: number | null })[]
}

/**
 * Saves the whole sheet at once, if it is still the one that the person saw: `version` is the one that was read with
 * it. What teams have in place of a limit goes with the limit.
 */
export async function saveSheet<T>(
  deps: Deps,
  member: Member,
  { version, ...sent }: SentSheet & { version: number },
  answer: (tx: Tx) => Promise<T>,
): Promise<T> {
  const { companyId, userId: actorId } = member
  return changeSettings(
    deps,
    member,
    (may) => may('settings.manage'),
    async (tx) => {
      const { row, version: seen, sheet: current, exceptions } = await storedPolicy(tx, companyId)
      const next = await readSheet(tx, companyId, sent, current)
      const change = differences(current, next)
      // What is there already is no change, such as when an answer was lost.
      if (row !== null && change === null) return answer(tx)
      versionGuard(version, seen)

      const dropped = exceptions.filter(
        (each) => each.subject === 'limit' && !next.limits.some((limit) => isSameLimit(limit, each)),
      )
      for (const { categoryId, unit } of dropped) {
        if (categoryId !== null && unit !== null) await dropLimitExceptions(tx, companyId, { categoryId, unit })
      }
      const columns = { ...columnsOf(next), isSet: true, version: version + 1, changedAt: new Date() }
      await tx
        .insert(policy)
        .values({ companyId, ...columns })
        .onConflictDoUpdate({ target: policy.companyId, set: columns })
      await writeAmounts(tx, companyId, next)
      await writeRules(tx, companyId, next)

      const result = await answer(tx)
      if (JSON.stringify(blockingRules(current)) !== JSON.stringify(blockingRules(next))) {
        await tellApprovalRulesChanged(tx, deps, member)
      }
      const gone = dropped.length > 0
      await recordSettingChange(tx, deps, {
        ...{ companyId, actorId, area: 'rule' },
        before: { ...change?.before, ...(row === null && { policy: false }), ...(gone && { exceptions: dropped }) },
        after: { ...change?.after, ...(row === null && { policy: true }), ...(gone && { exceptions: [] }) },
      })
      return result
    },
  )
}

/** Checks what was sent against what the company has, and puts it in the order of the sheet. */
async function readSheet(tx: Tx, companyId: string, sent: SentSheet, current: Sheet): Promise<Sheet> {
  const countries = sent.meals.amounts.map(({ country }) => country)
  requireCountries([...countries, sent.city?.country ?? null])
  const repeated = countries.filter((country, index) => countries.indexOf(country) < index)
  refuseAny(
    'PLACE_TWICE',
    repeated.map((country) => nameOf({ city: null, country })),
  )
  refuseAny('AMOUNT_INVALID', wrongAmounts(sent))
  const limits = sent.limits.map((limit) => ({ ...limit, categoryId: limit.categoryId.toLowerCase() }))
  const twice = limits.filter((limit, index) => limits.findIndex((each) => isSameLimit(each, limit)) < index)
  refuseAny(
    'LIMIT_TWICE',
    twice.map(({ categoryId }) => categoryId),
  )
  const categories = await tx
    .select({ id: category.id, archivedAt: category.archivedAt })
    .from(category)
    .where(eq(category.companyId, companyId))
    .orderBy(asc(category.position), asc(category.createdAt), asc(category.id))
  // One that was archived since keeps the limit that it had, and gets no other.
  const isKnown = (limit: SentSheet['limits'][number]) =>
    categories.some(
      ({ id, archivedAt }) =>
        id === limit.categoryId && (archivedAt === null || current.limits.some((each) => isSameLimit(each, limit))),
    )
  refuseAny(
    'UNKNOWN_CATEGORY',
    limits.filter((limit) => !isKnown(limit)).map(({ categoryId }) => categoryId),
  )
  refuseAny('RULE_INCOMPLETE', incompleteRules(sent))
  const [city] = readPlaces(sent.city ? [sent.city] : [])
  return arranged(
    {
      ...sent,
      limits: limits.flatMap(({ amount, ...limit }) => (amount === null ? [] : [{ ...limit, amount }])),
      city: sent.city && { ...sent.city, city: city?.city ?? sent.city.city },
      neverPaid: sent.neverPaid.map((each) => lineOf(each, NEVER_PAID_LENGTH)),
      words: sent.words === null || sent.words.trim() === '' ? null : noteOf(sent.words),
    },
    categories,
  )
}

/** Where an amount is wrong: the name of the rule, the country of a line of the meals, or the category of a limit. */
function wrongAmounts({ meals, guests, limits, receipt }: SentSheet): string[] {
  const isWrong = (amount: number | null) => amount !== null && !isAmount(amount)
  return [
    ...meals.amounts.flatMap((line) =>
      MEAL_SUBJECTS.some((meal) => isWrong(line[meal])) ? [line.country ?? 'meals'] : [],
    ),
    ...(isWrong(guests.amount) ? ['guests'] : []),
    // A limit is nothing but its amount, so one that is off needs it too.
    ...limits
      .filter(({ amount, level }) => isWrong(amount) || (amount === null && level === null))
      .map(({ categoryId }) => categoryId),
    ...(isWrong(receipt.above) ? ['receipt'] : []),
  ]
}

/**
 * The rules that are on and lack the number or the class without which they say nothing, by their name in the sheet, or
 * the category of a limit.
 */
function incompleteRules(sheet: SentSheet): string[] {
  const has = {
    meals: sheet.meals.amounts.some((each) => MEAL_SUBJECTS.some((meal) => each[meal] !== null)),
    guests: sheet.guests.amount !== null,
    hotelBooking: sheet.hotelBooking.days !== null,
    shortFlight: sheet.shortFlight.days !== null,
    longFlight: sheet.longFlight.days !== null,
    train: sheet.train.travelClass !== null,
    receipt: sheet.receipt.above !== null,
    delay: sheet.delay.days !== null,
  }
  return [
    ...(Object.keys(has) as (keyof typeof has)[]).filter((rule) => sheet[rule].level !== null && !has[rule]),
    ...sheet.limits
      .filter(({ amount, level }) => amount === null && level !== null)
      .map(({ categoryId }) => categoryId),
  ]
}

type RuleLevel = RuleRow['level']
/** Whether a rule is one of `expenseRule`, which knows these two levels alone. */
const isRuleLevel = (level: PolicyLevel | null): level is RuleLevel => level === 'warn' || level === 'block'
const ofPolicy = <Level extends string>(level: Level | null) => (level === 'inform' ? ('inform' as const) : null)

function columnsOf(sheet: Sheet): Omit<typeof policy.$inferInsert, 'companyId'> {
  const { shortFlight, longFlight, receipt, delay } = sheet
  return {
    mealsLevel: sheet.meals.level,
    guestsLevel: sheet.guests.level,
    hotelsLevel: sheet.hotels.level,
    hotelBookingLevel: sheet.hotelBooking.level,
    hotelBookingDays: sheet.hotelBooking.days,
    shortFlightLevel: shortFlight.level,
    shortFlightDays: shortFlight.days,
    shortFlightClass: shortFlight.travelClass,
    longFlightLevel: longFlight.level,
    longFlightDays: longFlight.days,
    longFlightClass: longFlight.travelClass,
    longFlightFromKm: sheet.longFlightFromKm,
    trainLevel: sheet.train.level,
    trainClass: sheet.train.travelClass,
    city: sheet.city?.city ?? null,
    cityCountry: sheet.city?.country ?? null,
    cityId: sheet.city?.cityId ?? null,
    neverPaid: sheet.neverPaid,
    words: sheet.words,
    receiptLevel: ofPolicy(receipt.level),
    receiptAbove: isRuleLevel(receipt.level) ? null : receipt.above,
    delayLevel: ofPolicy(delay.level),
    delayDays: isRuleLevel(delay.level) ? null : delay.days,
    duplicateLevel: ofPolicy(sheet.duplicate.level),
  }
}

/** Writes the general amounts of the sheet anew. The hotel nights and the teams are not on it. */
async function writeAmounts(tx: Tx, companyId: string, sheet: Sheet): Promise<void> {
  const subjects = [...MEAL_SUBJECTS, 'guests', 'limit'] as const
  await tx
    .delete(policyAmount)
    .where(
      and(
        eq(policyAmount.companyId, companyId),
        isNull(policyAmount.teamId),
        inArray(policyAmount.subject, [...subjects]),
      ),
    )
  const rows: (typeof policyAmount.$inferInsert)[] = [
    ...sheet.meals.amounts.flatMap(({ country, ...amounts }) =>
      MEAL_SUBJECTS.map((subject) => ({ companyId, subject, country, amount: amounts[subject] })),
    ),
    { companyId, subject: 'guests' as const, amount: sheet.guests.amount },
    ...sheet.limits
      .filter(({ unit, level }) => unit !== 'expense' || !isRuleLevel(level))
      .map((limit) => ({ companyId, subject: 'limit' as const, ...limit })),
  ].filter(({ amount }) => amount !== null)
  if (rows.length > 0) await tx.insert(policyAmount).values(rows)
}

/** Brings the rules of `expenseRule` to what the sheet says. One that stays keeps its id, which other clients hold. */
async function writeRules(tx: Tx, companyId: string, sheet: Sheet): Promise<void> {
  const { receipt, delay, duplicate } = sheet
  const none = { categoryId: null, amount: null, days: null }
  const wanted = [
    ...sheet.limits
      .filter(({ unit }) => unit === 'expense')
      .map(({ categoryId, amount, level }) => ({ ...none, kind: 'limit' as const, categoryId, amount, level })),
    { ...none, kind: 'receipt-required' as const, amount: receipt.above, level: receipt.level },
    { ...none, kind: 'max-delay' as const, days: delay.days, level: delay.level },
    { ...none, kind: 'duplicate' as const, level: duplicate.level },
  ].flatMap(({ level, ...rule }) => (isRuleLevel(level) ? [{ ...rule, level }] : []))
  const there = await tx.select().from(expenseRule).where(eq(expenseRule.companyId, companyId))
  const isSame = (one: Pick<RuleRow, 'kind' | 'categoryId'>, other: Pick<RuleRow, 'kind' | 'categoryId'>) =>
    one.kind === other.kind && one.categoryId === other.categoryId
  const byId = (id: string) => and(eq(expenseRule.companyId, companyId), eq(expenseRule.id, id))

  for (const row of there) {
    if (!wanted.some((rule) => isSame(rule, row))) await tx.delete(expenseRule).where(byId(row.id))
  }
  for (const rule of wanted) {
    const row = there.find((each) => isSame(rule, each))
    const { amount, days, level } = rule
    if (!row) await tx.insert(expenseRule).values({ companyId, ...rule })
    else if (differences(row, { amount, days, level })) {
      await tx.update(expenseRule).set({ amount, days, level }).where(byId(row.id))
    }
  }
}
