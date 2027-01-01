import {
  type AnyCountry,
  type DistanceUnit,
  formatNumber,
  isTwoAmounts,
  LIMIT_UNITS,
  MEALS,
  type PolicyLevel,
  parseAmount,
  type RegionalLocale,
  type TwoAmounts,
} from '@reimbear/core'
import { typedAmount } from '../configure/format.ts'
import { gapAmount, isAmount, type LimitUnit, type Rules, type SheetBody } from './policyTypes.ts'

// The sheet of the policy as it is typed: every number is the text in its gap, until it is saved.

export type LevelOrOff = PolicyLevel | 'off'
export type LimitKey = { categoryId: string; unit: LimitUnit }

export type Draft = {
  /** What stands in each gap: a number, or a class to travel in. */
  gaps: Readonly<Record<string, string>>
  /**
   * What an amount in a gap means, where nobody has to guess: the page wrote it, or the person was asked. It counts as
   * long as that text stands in the gap, since `1.284` can be read in two ways in dinars.
   */
  meant: Readonly<Record<string, Meant>>
  levels: Readonly<Record<string, LevelOrOff>>
  /** The countries that have amounts for meals of their own. */
  countries: readonly string[]
  limits: readonly LimitKey[]
  city: Rules['city']
  /** One on each line. */
  neverPaid: string
  words: string
}

type Meant = { text: string; amount: number }

export type Context = {
  currency: string
  /** That of the company, whose people can group digits in their own way. */
  country: AnyCountry
  distanceUnit: DistanceUnit
  locale: RegionalLocale
}

export const EVERYWHERE = 'everywhere'
export const MEAL_GAPS = [...MEALS, 'day'] as const
/** The gap for a night where no place has an amount. It is saved with the sheet, as a place. */
export const ELSEWHERE = 'elsewhere'
/**
 * How the sheet shows that gap: as one that the rule for hotels needs, as one that was typed while another amount counts
 * already, or not at all.
 */
export type NightGap = 'needed' | 'offered' | null
export const LONG_FROM = 'longFrom'

export const mealGap = (place: string, meal: (typeof MEAL_GAPS)[number]) => `meals.${place}.${meal}`
export const limitId = ({ categoryId, unit }: LimitKey) => `limit.${categoryId}.${unit}`
/** The gaps of a line of the meals are one thing for whoever reads what is wrong with them. */
export const lineOfGap = (gap: string) => (gap.startsWith('meals.') ? gap.slice(0, gap.lastIndexOf('.')) : gap)
const classGap = (rule: string) => `${rule}.class`

/** The rules that hold a number of days. */
const DAYS = ['hotelBooking', 'shortFlight', 'longFlight', 'delay'] as const
const FIXED = ['meals', 'guests', 'hotels', ...DAYS, 'train', 'receipt', 'duplicate'] as const
export type FixedRule = (typeof FIXED)[number]

/** What a rule that is off usually starts from when someone puts it on. */
const USUAL: Readonly<Record<string, string>> = {
  ...{ hotelBooking: '14', shortFlight: '7', longFlight: '30', delay: '90', receipt: '0' },
}

const KM_PER_MILE = 1.609344
/** Half of the way around the earth, which no flight exceeds. */
const LONGEST_KM = 20_100
export const longestIn = (unit: DistanceUnit) => (unit === 'mile' ? Math.floor(LONGEST_KM / KM_PER_MILE) : LONGEST_KM)
/** A distance of the policy, which is stored in whole kilometres, in the unit of the company. */
export const inUnitOf = (unit: DistanceUnit, km: number) => (unit === 'mile' ? Math.round(km / KM_PER_MILE) : km)

const orOff = (level: PolicyLevel | null): LevelOrOff => level ?? 'off'

/** What the page writes into gaps for amounts, and what it means by it. */
function writtenIn(amounts: Readonly<Record<string, number | null>>, { currency, locale }: Context) {
  const written = Object.entries(amounts).map(([gap, amount]) => {
    return { gap, text: gapAmount(amount, currency, locale), amount }
  })
  return {
    gaps: Object.fromEntries(written.map(({ gap, text }) => [gap, text])),
    meant: Object.fromEntries(
      written.flatMap(({ gap, text, amount }) => (amount === null ? [] : [[gap, { text, amount }]])),
    ),
  }
}

/** Puts an amount into a gap that nobody has to ask about any more. */
export function withAmount(
  draft: Draft,
  gap: string,
  amount: number | null,
  context: Context,
): Pick<Draft, 'gaps' | 'meant'> {
  const { gaps, meant } = writtenIn({ [gap]: amount }, context)
  return { gaps: { ...draft.gaps, ...gaps }, meant: { ...draft.meant, ...meant } }
}

/** The same for the one that was chosen of two, written as a person types it. */
export function withAnswer(draft: Draft, gap: string, amount: number, { currency, locale }: Context) {
  const text = typedAmount(amount, currency, locale)
  return { gaps: { ...draft.gaps, [gap]: text }, meant: { ...draft.meant, [gap]: { text, amount } } }
}

export function draftOf(rules: Rules, context: Context): Draft {
  const { distanceUnit, locale } = context
  const days = (value: number | null) => (value === null ? '' : String(value))
  const { meals, guests, hotels, hotelBooking, shortFlight, longFlight, train, limits, receipt, delay } = rules
  const amounts = writtenIn(
    {
      ...Object.fromEntries(
        meals.amounts.flatMap(({ country, ...line }) =>
          MEAL_GAPS.map((meal) => [mealGap(country ?? EVERYWHERE, meal), line[meal]]),
        ),
      ),
      ...Object.fromEntries(limits.map((limit) => [limitId(limit), limit.amount])),
      guests: guests.amount,
      receipt: receipt.above,
    },
    context,
  )
  return {
    meant: amounts.meant,
    gaps: {
      ...amounts.gaps,
      hotelBooking: days(hotelBooking.days),
      shortFlight: days(shortFlight.days),
      [classGap('shortFlight')]: shortFlight.travelClass ?? '',
      longFlight: days(longFlight.days),
      [classGap('longFlight')]: longFlight.travelClass ?? '',
      [classGap('train')]: train.travelClass ?? 'second',
      [LONG_FROM]: formatNumber(inUnitOf(distanceUnit, rules.longFlightFromKm), locale),
      delay: days(delay.days),
      [ELSEWHERE]: '',
    },
    levels: {
      meals: orOff(meals.level),
      guests: orOff(guests.level),
      hotels: orOff(hotels.level),
      hotelBooking: orOff(hotelBooking.level),
      shortFlight: orOff(shortFlight.level),
      longFlight: orOff(longFlight.level),
      train: orOff(train.level),
      receipt: orOff(receipt.level),
      delay: orOff(delay.level),
      duplicate: orOff(rules.duplicate.level),
      ...Object.fromEntries(limits.map((limit) => [limitId(limit), orOff(limit.level)])),
    },
    countries: meals.amounts.flatMap(({ country }) => country ?? []),
    limits: limits.map(({ categoryId, unit }) => ({ categoryId, unit })),
    city: rules.city,
    neverPaid: rules.neverPaid.join('\n'),
    words: rules.words ?? '',
  }
}

/** Puts a rule on another level. One that is put on gets its usual number, if it has none yet. */
export function withLevel(draft: Draft, rule: string, level: LevelOrOff): Partial<Draft> {
  const usual = USUAL[rule]
  const isEmpty = (draft.gaps[rule] ?? '').trim() === ''
  return {
    levels: { ...draft.levels, [rule]: level },
    ...(level !== 'off' && usual !== undefined && isEmpty && { gaps: { ...draft.gaps, [rule]: usual } }),
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading what was typed
// ---------------------------------------------------------------------------------------------------------------------

/** The gaps that hold an amount, by the draft that they stand in. */
function amountGapsOf({ countries, limits }: Draft): string[] {
  return [
    ...[EVERYWHERE, ...countries].flatMap((place) => MEAL_GAPS.map((meal) => mealGap(place, meal))),
    ...['guests', 'receipt', ELSEWHERE],
    ...limits.map(limitId),
  ]
}

const textIn = ({ gaps }: Draft, gap: string) => (gaps[gap] ?? '').trim()

function readIn(draft: Draft, gap: string, { currency, country }: Context): number | TwoAmounts | null {
  const text = textIn(draft, gap)
  const meant = draft.meant[gap]
  const read = meant?.text === text ? meant.amount : parseAmount(text, currency, { country })
  return isTwoAmounts(read) || isAmount(read) ? read : null
}

function amountIn(draft: Draft, gap: string, context: Context): number | null {
  const read = readIn(draft, gap, context)
  return isTwoAmounts(read) ? null : read
}

/** The two amounts that a gap can mean, as long as the person has not said which. */
export function twoIn(draft: Draft, gap: string, context: Context): TwoAmounts | null {
  const read = readIn(draft, gap, context)
  return isTwoAmounts(read) ? read : null
}

function daysIn(draft: Draft, gap: string): number | null {
  const text = textIn(draft, gap)
  const days = /^\d{1,3}$/.test(text) ? Number(text) : 0
  return days >= 1 && days <= 366 ? days : null
}

function kmIn(draft: Draft, { distanceUnit }: Context): number | null {
  const text = textIn(draft, LONG_FROM)
  // Thousands can stand in groups, as the page writes them.
  const distance = /^\d{1,3}(?:[.,'’\s]?\d{3})?$/.test(text) ? Number(text.replace(/\D/g, '')) : 0
  if (distance < 1 || distance > longestIn(distanceUnit)) return null
  return distanceUnit === 'mile' ? Math.round(distance * KM_PER_MILE) : distance
}

const linesIn = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')

export type Wrong = 'amount' | 'two' | 'days' | 'distance' | 'meals' | 'country' | 'neverPaid'
const MOST_NEVER_PAID = 50
const NEVER_PAID_LENGTH = 200
export const WORDS_LENGTH = 5_000

/**
 * The gaps that cannot be saved as they are, each with what it needs. Where no place has an amount for a night yet, the
 * rule for hotels says nothing without one.
 */
export function wrongIn(draft: Draft, context: Context, night: NightGap): Record<string, Wrong> {
  const isOn = (rule: string) => (draft.levels[rule] ?? 'off') !== 'off'
  const isEmpty = (gap: string) => textIn(draft, gap) === ''
  const wrong: Record<string, Wrong> = {}
  const needed = new Set([
    ...['guests', 'receipt'].filter(isOn),
    ...(night === 'needed' && isOn('hotels') ? [ELSEWHERE] : []),
    // A limit is nothing but its amount, also while it is off.
    ...draft.limits.map(limitId),
  ])
  for (const gap of amountGapsOf(draft)) {
    if (gap === ELSEWHERE && night === null) continue
    if (isEmpty(gap) ? needed.has(gap) : amountIn(draft, gap, context) === null) {
      wrong[gap] = twoIn(draft, gap, context) ? 'two' : 'amount'
    }
  }
  for (const rule of DAYS) {
    if (isEmpty(rule) ? isOn(rule) : daysIn(draft, rule) === null) wrong[rule] = 'days'
  }
  if (kmIn(draft, context) === null) wrong[LONG_FROM] = 'distance'
  const isBlank = (place: string) => MEAL_GAPS.every((meal) => isEmpty(mealGap(place, meal)))
  for (const country of draft.countries) {
    if (isBlank(country)) wrong[mealGap(country, 'breakfast')] = 'country'
  }
  if (isOn('meals') && draft.countries.length === 0 && isBlank(EVERYWHERE)) {
    wrong[mealGap(EVERYWHERE, 'breakfast')] = 'meals'
  }
  const never = linesIn(draft.neverPaid)
  if (never.length > MOST_NEVER_PAID || never.some((line) => [...line].length > NEVER_PAID_LENGTH)) {
    wrong.neverPaid = 'neverPaid'
  }
  return wrong
}

/**
 * The sheet as the API takes it. What nobody changed goes back as it was read: the text in a gap can say less, such as
 * a distance in whole miles.
 */
export function sheetOf(draft: Draft, rules: Rules, context: Context): Omit<SheetBody, 'version'> {
  const saved = draftOf(rules, context)
  const isSame = (gap: string) => draft.gaps[gap] === saved.gaps[gap]
  const level = (rule: string): PolicyLevel | null => {
    const now = draft.levels[rule] ?? 'off'
    return now === 'off' ? null : now
  }
  const amount = (gap: string) => amountIn(draft, gap, context)
  const flight = (rule: 'shortFlight' | 'longFlight') => ({
    // The sheet offers them no other level.
    level: level(rule) as Rules['shortFlight']['level'],
    days: daysIn(draft, rule),
    travelClass: (draft.gaps[classGap(rule)] || null) as Rules['shortFlight']['travelClass'],
  })
  return {
    meals: {
      level: level('meals'),
      amounts: [EVERYWHERE, ...draft.countries].map((place) => ({
        country: place === EVERYWHERE ? null : place,
        breakfast: amount(mealGap(place, 'breakfast')),
        lunch: amount(mealGap(place, 'lunch')),
        dinner: amount(mealGap(place, 'dinner')),
        day: amount(mealGap(place, 'day')),
      })),
    },
    guests: { level: level('guests'), amount: amount('guests') },
    hotels: { level: level('hotels') },
    hotelBooking: {
      level: level('hotelBooking') as Rules['hotelBooking']['level'],
      days: daysIn(draft, 'hotelBooking'),
    },
    shortFlight: flight('shortFlight'),
    longFlight: flight('longFlight'),
    longFlightFromKm: isSame(LONG_FROM) ? rules.longFlightFromKm : (kmIn(draft, context) ?? rules.longFlightFromKm),
    city: draft.city,
    train: {
      level: level('train') as Rules['train']['level'],
      travelClass:
        isSame(classGap('train')) && level('train') === null
          ? rules.train.travelClass
          : (draft.gaps[classGap('train')] as Rules['train']['travelClass']),
    },
    limits: draft.limits.map((limit) => ({ ...limit, amount: amount(limitId(limit)), level: level(limitId(limit)) })),
    receipt: { level: level('receipt'), above: amount('receipt') },
    delay: { level: level('delay'), days: daysIn(draft, 'delay') },
    duplicate: { level: level('duplicate') },
    neverPaid: linesIn(draft.neverPaid),
    words: draft.words.trim() === '' ? null : draft.words,
  }
}

/** The amount that was typed for everywhere else, which is saved as a place. */
export const nightIn = (draft: Draft, context: Context) => amountIn(draft, ELSEWHERE, context)

// ---------------------------------------------------------------------------------------------------------------------
// What changed
// ---------------------------------------------------------------------------------------------------------------------

const isSameCity = (one: Draft['city'], other: Draft['city']) =>
  one?.cityId === other?.cityId && one?.city === other?.city && one?.country === other?.country

/** Whether a gap says the same in two drafts: `50` and `50.00` do, and `1.284` can say two things. */
function isSameIn(gap: string, one: Draft, other: Draft, context: Context): boolean {
  if (gap === LONG_FROM && kmIn(one, context) !== null) return kmIn(one, context) === kmIn(other, context)
  const [first, second] = [readIn(one, gap, context), readIn(other, gap, context)]
  if (typeof first === 'number' && typeof second === 'number') return first === second
  return textIn(one, gap) === textIn(other, gap) && typeof first === typeof second
}

const keysOf = (...records: Readonly<Record<string, unknown>>[]) => [...new Set(records.flatMap(Object.keys))]

const CLASSES = [classGap('shortFlight'), classGap('longFlight'), classGap('train')]

/**
 * How many things on the sheet differ from what is saved. A line that came or went is one, with all that is in it. The
 * amount for everywhere else is no part of the saved sheet.
 */
export function countChanges(draft: Draft, saved: Draft, context: Context): number {
  const inBoth = {
    countries: draft.countries.filter((country) => saved.countries.includes(country)),
    limits: draft.limits.filter((limit) => saved.limits.some((each) => limitId(each) === limitId(limit))),
  }
  const lines = (one: Pick<Draft, 'countries' | 'limits'>) => one.countries.length + one.limits.length
  const gaps = [...amountGapsOf({ ...draft, ...inBoth }), ...DAYS, ...CLASSES, LONG_FROM].filter(
    (gap) => gap !== ELSEWHERE && !isSameIn(gap, draft, saved, context),
  )
  const levels = [...FIXED, ...inBoth.limits.map(limitId)].filter((rule) => draft.levels[rule] !== saved.levels[rule])
  const others = [
    draft.neverPaid.trim() !== saved.neverPaid.trim(),
    draft.words.trim() !== saved.words.trim(),
    !isSameCity(draft.city, saved.city),
  ].filter(Boolean)
  const moved = lines(draft) + lines(saved) - 2 * lines(inBoth)
  return moved + gaps.length + levels.length + others.length
}

/**
 * Puts what one person changed on a sheet that somebody else saved meanwhile. `base` is the one that the person began
 * with. What they did not touch follows the new one, and a line that they filled in stays although it is gone there.
 */
export function rebased(draft: Draft, base: Draft, next: Draft, context: Context): Draft {
  const gapsOf = (key: string) =>
    keysOf(draft.gaps, base.gaps).filter((gap) => gap === key || gap.startsWith(`${key}.`))
  const hasTyped = (key: string) => gapsOf(key).some((gap) => !isSameIn(gap, draft, base, context))
  const hasChanged = (rule: string) => draft.levels[rule] !== base.levels[rule]
  const mix = <Value>(
    mine: Readonly<Record<string, Value>>,
    theirs: Readonly<Record<string, Value>>,
    isMine: (key: string) => boolean,
  ) =>
    Object.fromEntries(
      keysOf(mine, theirs).flatMap((key) => {
        const value = isMine(key) ? mine[key] : theirs[key]
        return value === undefined ? [] : [[key, value]]
      }),
    )
  const lines = <Line>(
    list: (one: Draft) => readonly Line[],
    keyOf: (line: Line) => string,
    isMine: (line: Line) => boolean,
  ) => {
    const has = (one: Draft, line: Line) => list(one).some((each) => keyOf(each) === keyOf(line))
    const kept = list(next).filter((line) => has(draft, line) || !has(base, line))
    const own = list(draft).filter((line) => !has(next, line) && (!has(base, line) || isMine(line)))
    return [...kept, ...own]
  }
  const countries = lines(
    ({ countries }) => countries,
    (country) => country,
    (country) => hasTyped(`meals.${country}`),
  )
  const limits = lines(
    ({ limits }) => limits,
    limitId,
    (limit) => hasTyped(limitId(limit)) || hasChanged(limitId(limit)),
  )
  /** One that was typed, or is in no gap of theirs any more. */
  const isOwn = (gap: string) => !isSameIn(gap, draft, base, context) || next.gaps[gap] === undefined
  return {
    gaps: mix(draft.gaps, next.gaps, isOwn),
    meant: mix(draft.meant, next.meant, isOwn),
    // A number that was typed says nothing on a rule that is off, so the level of the person comes with it.
    levels: mix(
      draft.levels,
      next.levels,
      (rule) => hasChanged(rule) || next.levels[rule] === undefined || (next.levels[rule] === 'off' && hasTyped(rule)),
    ),
    countries,
    limits,
    city: isSameCity(draft.city, base.city) ? next.city : draft.city,
    neverPaid: draft.neverPaid === base.neverPaid ? next.neverPaid : draft.neverPaid,
    words: draft.words === base.words ? next.words : draft.words,
  }
}

/** Adds a limit at the end of its category, in the order in which the sheet will have it. */
export function withLimit(draft: Draft, limit: LimitKey, amount: number, context: Context): Partial<Draft> {
  const at = draft.limits.findLastIndex(
    ({ categoryId, unit }) =>
      categoryId === limit.categoryId && LIMIT_UNITS.indexOf(unit) < LIMIT_UNITS.indexOf(limit.unit),
  )
  const limits = at < 0 ? [...draft.limits, limit] : draft.limits.toSpliced(at + 1, 0, limit)
  const id = limitId(limit)
  return { limits, ...withAmount(draft, id, amount, context), levels: { ...draft.levels, [id]: 'warn' } }
}

// ---------------------------------------------------------------------------------------------------------------------
// What is more likely a slip of the keyboard
// ---------------------------------------------------------------------------------------------------------------------

/** Days after which an expense that comes late is likely to be blocked by a slip. */
const FEW_DAYS = 7

/**
 * What the draft would stop for everybody: an expense after the few `days`, or every one of a category, whose limit is
 * zero. Only what it changes counts.
 */
export function doubtsIn(draft: Draft, saved: Draft, context: Context): { days: number | null; shut: string[] } {
  const changes = (rule: string) => draft.levels[rule] !== saved.levels[rule] || !isSameIn(rule, draft, saved, context)
  const blocks = (rule: string) => draft.levels[rule] === 'block' && changes(rule)
  const days = daysIn(draft, 'delay')
  return {
    days: blocks('delay') && days !== null && days <= FEW_DAYS ? days : null,
    shut: draft.limits
      .filter((limit) => blocks(limitId(limit)) && amountIn(draft, limitId(limit), context) === 0)
      .map(({ categoryId }) => categoryId),
  }
}
