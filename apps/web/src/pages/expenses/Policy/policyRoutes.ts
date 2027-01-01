import type { paths } from '@reimbear/api-types'
import { MEALS, type Policy, type PolicyAmount, type PolicyException } from '@reimbear/core'
import { api } from '../../../api/client.ts'
import type { Language } from '../../../i18n/index.ts'
import { type Destination, queryOf } from './destination.ts'

type Answered<Path extends '/api/policy' | '/api/policy/trip' | '/api/places'> =
  paths[Path]['get']['responses'][200]['content']['application/json']

export type PolicySheet = Answered<'/api/policy'>
export type Trip = Answered<'/api/policy/trip'>
export type FoundPlaces = Answered<'/api/places'>
export type FoundPlace = FoundPlaces['places'][number]
export type Ask = NonNullable<PolicySheet['ask']>
export type Level = NonNullable<PolicySheet['rules']['meals']['level']>

export const readPolicy = (language: Language) => api.GET('/api/policy', { params: { query: { language } } })

/** Without a text, the places of the company itself. */
export const findPlaces = (text: string, language: Language) =>
  api.GET('/api/places', { params: { query: { language, ...(text !== '' && { q: text }) } } })

/** The day of the departure is not asked about: the page counts from it by itself, and it stays on the device. */
export const readTrip = (destination: Destination, language: Language) =>
  api.GET('/api/policy/trip', { params: { query: { ...queryOf(destination), language } } })

/** What a meal may cost, in the order of a day. */
export const MEAL_SUBJECTS = [...MEALS, 'day'] as const

/** What was read, as the functions of the policy take it: they choose between the country, the team and everybody. */
export function policyOf({ rules, team }: PolicySheet): Policy {
  const everywhere = { country: null, city: null, cityId: null }
  const { meals, guests, hotels, hotelBooking, shortFlight, longFlight, longFlightFromKm, train, limits } = rules
  const ofMeals = meals.amounts.flatMap((line): PolicyAmount[] =>
    MEAL_SUBJECTS.flatMap((subject) => {
      const amount = line[subject]
      return amount === null ? [] : [{ ...everywhere, country: line.country, subject, amount }]
    }),
  )
  return {
    ...{ meals, guests, hotels, hotelBooking, shortFlight, longFlight, longFlightFromKm, train },
    amounts: [
      ...ofMeals,
      ...(guests.amount === null ? [] : [{ ...everywhere, subject: 'guests' as const, amount: guests.amount }]),
    ],
    limits: limits.map(({ categoryId, ...limit }) => ({ ...limit, category: categoryId })),
    exceptions: (team?.exceptions ?? []).flatMap((each): PolicyException[] => {
      const { subject, categoryId: category, unit, amount, travelClass, country, city, cityId } = each
      if (subject === 'short-flight' || subject === 'long-flight') return travelClass ? [{ subject, travelClass }] : []
      if (amount === null) return []
      if (subject !== 'limit') return [{ subject, amount, country, city, cityId }]
      return category === null || unit === null ? [] : [{ subject, category, unit, amount }]
    }),
  }
}
