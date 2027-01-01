import { MEALS, policySubjectOf } from '@reimbear/core'
import type { ReadFacts } from '@reimbear/reading'
import { MEAL_SUBJECTS, type PolicySheet, policyOf } from '../Policy/policyRoutes.ts'
import { FACT_FIELDS, type FactField, type FormFacts, isBlank, keysOf, NO_FACTS } from './facts.ts'

// Which facts of an expense the policy of the company goes by. What it does not use is neither asked nor filled in.

/** What an expense of this kind is for the policy. */
export const isMeal = (kind: string | null | undefined) => policySubjectOf(kind ?? null) === 'meal'
export const isJourney = (kind: string | null | undefined) => kind === 'flight' || kind === 'train'

/** The facts by which a rule of the policy goes, also one that only informs, for each kind of expense. */
export type PolicyFacts = Record<'meal' | 'hotel' | 'journey', readonly FactField[]>

export const NO_RULE: PolicyFacts = { meal: [], hotel: [], journey: [] }

/**
 * For a policy that could not be asked for. Without the facts, whoever approves would be told that the person took them
 * out, and a fact that no rule uses is told to nobody.
 */
export const EVERY_FACT: PolicyFacts = {
  meal: ['meal', 'city'],
  hotel: ['city', 'nights'],
  journey: ['travelsBy', 'fromCity', 'toCity', 'bookedOn', 'departsOn'],
}

/** The server tells whoever approves about the same facts, where a rule warns or blocks. */
export function factsOfPolicy(policy: Pick<PolicySheet, 'isSet' | 'rules' | 'nights' | 'team'> | null): PolicyFacts {
  // Without a policy, the old rules can be in force, which ask for none of these.
  if (policy === null || !policy.isSet) return NO_RULE
  const { meals, guests, hotels, shortFlight, longFlight } = policy.rules
  const { elsewhere, places } = policy.nights
  const ofTeam = (subjects: readonly string[]) =>
    policy.team?.exceptions.filter(({ subject }) => subjects.includes(subject)) ?? []
  const hasMeals = ofTeam(MEALS).length > 0 || MEALS.some((meal) => meals.amounts.some((line) => line[meal] !== null))
  // A meal, a whole day or a guest can have another amount elsewhere.
  const mealPlaces = [
    ...(meals.level === null ? [] : [...meals.amounts.filter(hasAmount), ...ofTeam(MEAL_SUBJECTS)]),
    ...(guests.level === null ? [] : ofTeam(['guests'])),
  ]
  const hasNights = elsewhere !== null || places > 0 || ofTeam(['night']).length > 0
  const isAskedWhenBooked = [shortFlight, longFlight].some(({ level, days }) => level !== null && days !== null)
  return {
    meal: [
      ...(meals.level !== null && hasMeals ? (['meal'] as const) : []),
      ...(mealPlaces.some(({ country }) => country !== null) ? (['city'] as const) : []),
    ],
    hotel: hotels.level !== null && hasNights ? EVERY_FACT.hotel : [],
    journey: isAskedWhenBooked ? EVERY_FACT.journey : [],
  }
}

const hasAmount = (line: PolicySheet['rules']['meals']['amounts'][number]) =>
  MEAL_SUBJECTS.some((subject) => line[subject] !== null)

/** The categories where the policy counts the people at the table. */
export function countingPeople(
  sheet: PolicySheet | null,
  categories: readonly { id: string; kind: string | null }[],
): ReadonlySet<string> {
  if (!sheet?.isSet) return new Set()
  const { meals, guests, limits, amounts, exceptions } = policyOf(sheet)
  const entered = new Set([...amounts, ...exceptions].map(({ subject }) => subject))
  const isTableCounted =
    (meals.level !== null && MEAL_SUBJECTS.some((subject) => entered.has(subject))) ||
    (guests.level !== null && entered.has('guests'))
  return new Set([
    ...(isTableCounted ? categories.filter(({ kind }) => isMeal(kind)).map(({ id }) => id) : []),
    ...limits.filter(({ level, unit }) => level !== null && unit === 'person').map(({ category }) => category),
  ])
}

/** Those of an expense under a category of this kind, and no others are filled in. One is often for trains and flights. */
export function factsFor(policy: PolicyFacts, kind: string | null): readonly FactField[] {
  if (isJourney(kind)) return policy.journey
  const subject = policySubjectOf(kind)
  return subject === null ? [] : policy[subject]
}

type Asked = Pick<FormFacts, 'travelsBy'> & { kind: string | null; read: ReadFacts | undefined }

/**
 * The facts whose doubt the person has to settle, as on the server: those of the category, and under any other one what
 * is said of a flight.
 */
export function factsAsked(policy: PolicyFacts, { kind, travelsBy, read }: Asked): readonly FactField[] {
  const ofFlight = (name: FactField) =>
    policy.journey.includes(name) &&
    (travelsBy === 'flight' || (name === 'travelsBy' && read?.travelsBy?.value === 'flight'))
  const ofCategory = factsFor(policy, kind)
  return FACT_FIELDS.filter((name) => ofCategory.includes(name) || ofFlight(name))
}

/** What belongs together: a number of nights is about one city. */
const GROUPS = [['meal'], EVERY_FACT.hotel, EVERY_FACT.journey] as const satisfies (readonly FactField[])[]

/**
 * What means something under a category of this kind, whether or not the policy uses it: what was typed is not lost for
 * that. The city of a meal is only there for a policy with an amount for another country.
 */
const meant = (policy: PolicyFacts, kind: string | null): readonly FactField[] =>
  isMeal(kind) ? ['meal', ...policy.meal] : factsFor(EVERY_FACT, kind)

const pick = (from: Partial<FormFacts>, names: readonly FactField[]): Partial<FormFacts> =>
  Object.fromEntries(names.flatMap(keysOf).flatMap((key) => (key in from ? [[key, from[key]]] : [])))

/**
 * The facts of a form whose category is now one of this kind. What means nothing there goes, and `aside` keeps it while
 * the page is open: whoever chose a wrong category for a moment finds it again under the right one.
 */
export function factsUnder(kind: string | null, form: FormFacts, aside: Partial<FormFacts>, policy: PolicyFacts) {
  const now: Partial<FormFacts> = {}
  const kept = { ...aside }
  const stays = meant(policy, kind)
  for (const group of GROUPS) {
    const [here, gone] = [group.filter((name) => stays.includes(name)), group.filter((name) => !stays.includes(name))]
    const isSaid = (name: FactField) => !isBlank(form[name])
    if (gone.some(isSaid)) Object.assign(kept, pick(form, group))
    Object.assign(now, pick(NO_FACTS, gone))
    // What was typed meanwhile goes first, and what was said of another city is not put beside it.
    const isOther = (name: FactField) => isSaid(name) && name in kept && form[name] !== kept[name]
    if (here.some(isOther) || here.every(isSaid)) continue
    Object.assign(
      now,
      pick(
        { ...NO_FACTS, ...kept },
        here.filter((name) => !isSaid(name)),
      ),
    )
    // It comes back once: what is emptied afterwards stays empty.
    for (const key of here.flatMap(keysOf)) delete kept[key]
  }
  return { facts: now, aside: kept }
}
