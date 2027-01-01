import type { AnyCountry, PolicyLevel } from '@reimbear/core'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { countryName } from '../configure/format.ts'
import type { Category } from '../configure/types.ts'
import { type Context, MEAL_GAPS } from './draft.ts'
import type { Exception, Policy, Rules } from './policyTypes.ts'
import { useRuleWords } from './useRuleWords.ts'

/**
 * The values of one change, as the API keeps them: a part of the sheet, a rule of its own, a place, a list of places, or
 * what a team has. Each has only what it needs.
 */
type Values = Partial<Rules> &
  Partial<Omit<Exception, 'id'>> & {
    policy?: boolean
    kind?: 'limit' | 'receipt-required' | 'max-delay' | 'duplicate'
    level?: PolicyLevel | null
    days?: number | null
    places?: Place[]
    source?: string
    exceptions?: Partial<Exception>[]
  }
type Place = { country: string | null; city: string | null; amount: number }

const PARTS = ['meals', 'guests', 'hotels', 'hotelBooking', 'shortFlight', 'longFlight', 'train'] as const
/** What the values of a single rule have, and those of the sheet do not. */
const OF_ONE = ['kind', 'subject', 'level', 'amount', 'days'] as const

type WordsOf = { policy: Policy; categories: readonly Category[]; context: Context }

/** Says what a change of the policy did, one sentence for each thing that is different. */
export function useChangeWords({
  policy,
  categories,
  context,
}: WordsOf): (before: unknown, after: unknown) => string[] {
  const { t } = useTranslation()
  const locale = useLocale()
  const { amountOf, distanceOf, nameOfException, nameOfLimit, classOf } = useRuleWords({ policy, categories, context })

  const levelOf = (level: PolicyLevel | null | undefined) => t(`configure.parts.levels.${level ?? 'off'}`)
  const daysOf = (days: number | null | undefined) => (days ? t('configure.rules.late.count', { count: days }) : null)
  const placeOf = ({ country, city }: Pick<Place, 'country' | 'city'>) =>
    city ?? (country === null ? t('policySettings.places.elsewhere') : countryName(country as AnyCountry, locale))
  /** "Dinner: CHF 50. Before: CHF 45." What was not there before, or is gone, is null. Nothing where both are the same. */
  function turned(name: string, before: string | null, after: string | null): string[] {
    if (before === after) return []
    if (before === null) return [t('policySettings.history.added', { name, after })]
    return [t(`policySettings.history.${after === null ? 'removed' : 'turned'}`, { name, before, after: after ?? '' })]
  }
  const inOne = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(', ') || null

  function mealsIn(before: Rules['meals'], after: Rules['meals']): string[] {
    const name = t('policySettings.names.meals')
    const countries = new Set([...before.amounts, ...after.amounts].map(({ country }) => country))
    return [
      ...turned(name, levelOf(before.level), levelOf(after.level)),
      ...[...countries].flatMap((country) =>
        MEAL_GAPS.flatMap((meal) => {
          const of = ({ amounts }: Rules['meals']) => amounts.find((line) => line.country === country)?.[meal] ?? null
          const place = country === null ? t('policySettings.everywhere') : countryName(country as AnyCountry, locale)
          const [one, other] = [of(before), of(after)]
          return turned(
            `${t(`policySettings.subjects.${meal}`)}, ${place}`,
            one === null ? null : amountOf(one),
            other === null ? null : amountOf(other),
          )
        }),
      ),
    ]
  }

  function limitsIn(before: Rules['limits'], after: Rules['limits']): string[] {
    const wordsIn = (list: Rules['limits'], { categoryId, unit }: Rules['limits'][number]) => {
      const limit = list.find((each) => each.categoryId === categoryId && each.unit === unit)
      return limit ? inOne(amountOf(limit.amount), levelOf(limit.level)) : null
    }
    const added = after.filter((limit) => wordsIn(before, limit) === null)
    return [...before, ...added].flatMap((limit) =>
      turned(nameOfLimit(limit), wordsIn(before, limit), wordsIn(after, limit)),
    )
  }

  /** What the other parts of the sheet say in a few words. */
  function partOf(name: (typeof PARTS)[number], values: Values): string | null {
    const part = values[name]
    if (part === undefined) return null
    return inOne(
      'amount' in part && part.amount !== null && amountOf(part.amount),
      'days' in part && daysOf(part.days),
      'travelClass' in part &&
        part.travelClass !== null &&
        (name === 'train'
          ? t(`policySettings.trainClasses.${part.travelClass as 'second' | 'first'}`)
          : classOf(part.travelClass as NonNullable<Exception['travelClass']>)),
      levelOf(part.level),
    )
  }

  function sheetIn(before: Values, after: Values): string[] {
    const has = (part: keyof Rules) => before[part] !== undefined || after[part] !== undefined
    const receiptOf = ({ receipt }: Values) =>
      receipt ? inOne(receipt.above !== null && amountOf(receipt.above), levelOf(receipt.level)) : null
    const delayOf = ({ delay }: Values) => (delay ? inOne(daysOf(delay.days), levelOf(delay.level)) : null)
    return [
      ...(before.policy === false ? [t('policySettings.history.first')] : []),
      ...(before.meals && after.meals ? mealsIn(before.meals, after.meals) : []),
      ...PARTS.slice(1).flatMap((name) =>
        turned(t(`policySettings.names.${name}`), partOf(name, before), partOf(name, after)),
      ),
      ...(has('longFlightFromKm')
        ? turned(
            t('policySettings.history.longFrom'),
            distanceOf(before.longFlightFromKm ?? 0),
            distanceOf(after.longFlightFromKm ?? 0),
          )
        : []),
      ...(has('city')
        ? turned(t('policySettings.city.label'), before.city?.city ?? null, after.city?.city ?? null)
        : []),
      ...limitsIn(before.limits ?? [], after.limits ?? []),
      ...turned(t('configure.rules.receipt.name'), receiptOf(before), receiptOf(after)),
      ...turned(t('configure.rules.late.name'), delayOf(before), delayOf(after)),
      ...(has('duplicate')
        ? turned(t('configure.rules.duplicate.name'), levelOf(before.duplicate?.level), levelOf(after.duplicate?.level))
        : []),
      ...(has('neverPaid') ? [t('policySettings.history.text', { name: t('policySettings.parts.never') })] : []),
      ...(has('words') ? [t('policySettings.history.text', { name: t('policySettings.parts.words') })] : []),
    ]
  }

  function placesIn(before: Place[], after: Place[], source: string | undefined): string[] {
    const keyOf = ({ country, city }: Place) => `${country}|${city}`
    const known = new Map(before.map((place) => [keyOf(place), place]))
    const now = new Set(after.map(keyOf))
    const isOfficial = source === 'official-nights'
    const isUndone = source === 'official-nights-undone'
    return [
      ...(isOfficial ? [t('policySettings.history.official', { count: after.length })] : []),
      ...(isUndone ? [t('policySettings.history.officialUndone', { count: before.length })] : []),
      ...after.flatMap((place) => {
        const old = known.get(keyOf(place))
        // Of hundreds of new amounts, the sentence above says enough.
        if (isOfficial && !old) return []
        return turned(nightOf(place), old ? amountOf(old.amount) : null, amountOf(place.amount))
      }),
      ...before
        .filter((place) => !isUndone && !now.has(keyOf(place)))
        .flatMap((place) => turned(nightOf(place), amountOf(place.amount), null)),
    ]
  }
  const nightOf = (place: Pick<Place, 'country' | 'city'>) =>
    t('policySettings.history.night', { place: placeOf(place) })

  /** A rule that was changed by itself, a place, or what a team has. */
  function nameOfOne(values: Values): string {
    const { kind, teamId, subject, categoryId, days } = values
    if (teamId !== undefined) return nameOfException(values)
    if (subject === 'night') return nightOf({ country: values.country ?? null, city: values.city ?? null })
    if (kind === 'duplicate') return t('configure.rules.duplicate.name')
    if (kind === 'receipt-required') return t('configure.rules.receipt.name')
    // Only one rule has days. Of a limit that changed, the category is not kept.
    if (kind === 'max-delay' || days != null) return t('configure.rules.late.name')
    return categoryId ? nameOfLimit({ categoryId, unit: 'expense' }) : t('policySettings.history.rule')
  }
  function wordsOfOne({ amount, days, level, travelClass }: Values): string | null {
    return inOne(
      amount != null && amountOf(amount),
      daysOf(days),
      travelClass != null && classOf(travelClass),
      level !== undefined && levelOf(level),
    )
  }

  return (before, after) => {
    const [old, now] = [(before ?? {}) as Values, (after ?? {}) as Values]
    if (old.places || now.places) return placesIn(old.places ?? [], now.places ?? [], now.source)
    /** What went with a limit. */
    const gone = (old.exceptions ?? []).flatMap((each) =>
      each.amount == null ? [] : turned(nameOfException(each), amountOf(each.amount), null),
    )
    const isOne = OF_ONE.some((key) => key in old || key in now)
    if (!isOne) return [...sheetIn(old, now), ...gone]
    const words = [before === null ? null : wordsOfOne(old), after === null ? null : wordsOfOne(now)] as const
    return [...turned(nameOfOne({ ...old, ...now }), ...words), ...gone]
  }
}
