import {
  type AmountSubject,
  amountFor,
  type CountedAmount,
  classFor,
  convert,
  currencyOf,
  type DistanceUnit,
  type FlightLength,
  flightLength,
  isAnyCountry,
  isSameCity,
  lastDayToBook,
  type Policy,
  type PolicyLevel,
  type PolicyPlace,
  straightLineKm,
  todayIn,
} from '@reimbear/core'
import { cityById, type Language } from '@reimbear/places'
import type { Member } from '../auth/guard.ts'
import type { Tx } from '../db/client.ts'
import type { Deps } from '../deps.ts'
import { ApiError } from '../errors.ts'
import { rateFor } from '../rates/rates.ts'
import { accountingOf } from '../settings/service.ts'
import { cityOf, type NamedPlace, named, nightAt } from './find-places.ts'
import { countedPolicy, type MEAL_SUBJECTS, storedPolicy, teamOf } from './stored.ts'
import { type WhomToAsk, whomToAsk } from './whom-to-ask.ts'

/** From how far on a trip in the same country can be a flight: no train covers it in a few hours. */
const FLIES_AT_HOME_FROM_KM = 500

export type TripAsked = {
  /** The number of a city in the list. */
  city?: number
  /** A whole country, or that of `town`. */
  country?: string
  /** A town that the company wrote and that is not in the list. */
  town?: string
  leavesOn?: string
}

type Counted = Pick<CountedAmount, 'amount' | 'by' | 'isOfTeam'>
type NoAmount = { amount: null; by: null; isOfTeam: false }
const NO_AMOUNT: NoAmount = { amount: null, by: null, isOfTeam: false }

/** What counts for a trip. What is off, or has no amount, is null or not there. */
export type Trip = {
  isSet: boolean
  currency: string
  /** Null for everywhere else. */
  place: (NamedPlace & { distanceKm: number | null }) | null
  /** The city of the company. */
  from: string | null
  distanceUnit: DistanceUnit
  team: string | null
  isHome: boolean
  /** The amount is null where hotels have a rule and the place has no amount. */
  night: ({ level: PolicyLevel; about: About | null } & (Counted | NoAmount)) | null
  hotelDays: number | null
  train: { travelClass: string | null } | null
  flights: Flight[]
  meals: ({ level: PolicyLevel } & Record<(typeof MEAL_SUBJECTS)[number], Counted | null>) | null
  ask: WhomToAsk | null
}
type About = { amount: number; currency: string; rate: string; day: string; source: string }
type Flight = {
  length: FlightLength
  level: 'inform' | 'warn'
  days: number | null
  travelClass: string | null
  isOfTeam: boolean
  lastDay: string | null
  hasPassed: boolean | null
}

/** What one may spend on a trip there, and when to book it, by the same functions that judge the expenses later. */
export async function tripFor(
  tx: Tx,
  deps: Deps,
  { companyId, userId }: Member,
  asked: TripAsked,
  language: Language,
): Promise<Trip> {
  const settings = await accountingOf(tx, deps, companyId)
  const { currency, distanceUnit } = settings
  const today = todayIn(settings.timeZone, new Date())
  const stored = await storedPolicy(tx, companyId)
  const team = await teamOf(tx, { companyId, userId })
  const policy = countedPolicy(stored, team)

  const place = placeOf(asked, policy)
  const counted = place ?? { country: null, city: null, cityId: null }
  const homeCity = stored.sheet.city
  const home = homeCity && cityOf(homeCity)
  const there = place && cityOf(place)
  const distanceKm = home && there && straightLineKm(home, there)
  const way = {
    isHome: homeCity !== null && place !== null && isSameCity({ ...homeCity, cityId: home?.id ?? null }, place),
    isSameCountry: place?.country === (homeCity?.country ?? settings.country),
    ...{ distanceKm, fromCountry: homeCity?.country ?? null, toCountry: place?.country ?? null },
  }
  const night = nightAt(policy, counted)
  const hotels = policy?.hotels.level ?? null
  const meals = policy?.meals.level ?? null
  const mealAt = (subject: AmountSubject) => policy && counts(amountFor(policy, subject, counted))
  return {
    ...{ isSet: policy !== null, currency, distanceUnit, team: team?.name ?? null, isHome: way.isHome },
    place: place && { ...named(place, language), distanceKm },
    from: homeCity && named(homeCity, language).city,
    night: hotels && {
      level: hotels,
      ...(counts(night) ?? NO_AMOUNT),
      about: night && (await inMoneyOf(tx, place?.country ?? null, { amount: night.amount, currency, today })),
    },
    hotelDays: policy?.hotelBooking.level ? policy.hotelBooking.days : null,
    ...travelOf(policy, way, { leavesOn: asked.leavesOn ?? null, today }),
    meals: meals && {
      level: meals,
      ...{ breakfast: mealAt('breakfast'), lunch: mealAt('lunch'), dinner: mealAt('dinner'), day: mealAt('day') },
    },
    ask: [hotels, meals].includes('block') ? await whomToAsk(tx, userId) : null,
  }
}

/** Where somebody wants to go, or null for everywhere else. Refuses a place that nobody knows. */
function placeOf(
  { city, country, town }: TripAsked,
  policy: Policy | null,
): (PolicyPlace & { country: string }) | null {
  const unknown = () => new ApiError(422, 'UNKNOWN_PLACE')
  const isClear = city === undefined ? country !== undefined || town === undefined : (country ?? town) === undefined
  if (!isClear) throw new ApiError(400, 'INVALID_REQUEST')
  if (city !== undefined) {
    const found = cityById(city)
    if (!found) throw unknown()
    // In English. A town that was typed has its number already, as far as that is certain.
    return { country: found.country, city: found.names.en, cityId: found.id }
  }
  if (country === undefined) return null
  if (!isAnyCountry(country)) throw unknown()
  if (town === undefined) return { country, city: null, cityId: null }
  const asked = { country, city: town, cityId: null }
  // What a rule that is off says is nobody's business, and so are the towns in it.
  const amounts = policy?.hotels.level ? [...policy.amounts, ...policy.exceptions] : []
  const written = amounts.find((each) => 'city' in each && isSameCity(each, asked))
  if (!written || !('city' in written)) throw unknown()
  return { country, city: written.city, cityId: written.cityId }
}

const counts = (found: CountedAmount | null): Counted | null =>
  found && { amount: found.amount, by: found.by, isOfTeam: found.isOfTeam }

/** About how much it is where the money is another one, by the official rate of today. Null when there is none. */
async function inMoneyOf(
  tx: Tx,
  country: string | null,
  { amount, currency, today }: { amount: number; currency: string; today: string },
): Promise<About | null> {
  const local = country && currencyOf(country)
  if (!local || local === currency) return null
  const found = await rateFor(tx, { from: currency, to: local, day: today })
  return found && { amount: convert(amount, currency, local, found.rate), currency: local, ...found }
}

type Way = Parameters<typeof flightLength>[1] & { isHome: boolean; isSameCountry: boolean }

/**
 * How one travels there. Nothing at home, and a train within the country, where only a place that is known to be near
 * has no flight. Both kinds of flight, when nobody knows how far it is: each says itself when it counts.
 */
function travelOf(
  policy: Policy | null,
  way: Way,
  { leavesOn, today }: { leavesOn: string | null; today: string },
): Pick<Trip, 'train' | 'flights'> {
  if (policy === null || way.isHome) return { train: null, flights: [] }
  const train = way.isSameCountry && policy.train.level !== null ? { travelClass: policy.train.travelClass } : null
  const isNear = way.distanceKm !== null && way.distanceKm < FLIES_AT_HOME_FROM_KM
  if (way.isSameCountry && isNear) return { train, flights: [] }
  const length = flightLength(policy, way)
  const flights = (length === null ? (['short', 'long'] as const) : [length]).flatMap((each): Flight[] => {
    const { level, days } = policy[`${each}Flight`]
    const found = classFor(policy, each)
    if (level === null || (days === null && found === null)) return []
    const lastDay = leavesOn === null || days === null ? null : lastDayToBook(leavesOn, days)
    return [
      {
        ...{ length: each, level, days, travelClass: found?.travelClass ?? null, isOfTeam: found?.isOfTeam ?? false },
        ...{ lastDay, hasPassed: lastDay === null ? null : lastDay < today },
      },
    ]
  })
  return { train, flights }
}
