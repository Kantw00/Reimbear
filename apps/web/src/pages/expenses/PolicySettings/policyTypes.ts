import type { paths } from '@reimbear/api-types'
import type { RegionalLocale, TwoAmounts } from '@reimbear/core'
import { limitParts } from '../../../expenses/limits.ts'

// What the pages of the policy read and write, as the API describes it, and how they write an amount.

type AnswerTo<Path extends keyof paths, Method extends 'get' | 'post'> = paths[Path][Method] extends {
  responses: { 200: { content: { 'application/json': infer Body } } }
}
  ? Body
  : never

export type Policy = AnswerTo<'/api/policy', 'get'>
export type Rules = Policy['rules']
export type Limit = Rules['limits'][number]
export type LimitUnit = Limit['unit']
export type Team = NonNullable<Policy['teams']>[number]
export type Exception = Team['exceptions'][number]
export type TravelClass = NonNullable<Exception['travelClass']>
export type HotelPlace = AnswerTo<'/api/policy/places', 'get'>['places'][number]
export type Region = NonNullable<HotelPlace['region']>
export type Example = AnswerTo<'/api/policy/example', 'get'>
export type OfficialList = AnswerTo<'/api/policy/official-nights', 'get'>
export type OfficialOutcome = AnswerTo<'/api/policy/official-nights', 'post'>
export type ReadLine = AnswerTo<'/api/policy/places/read', 'post'>['lines'][number]
export type FoundCity = AnswerTo<'/api/places', 'get'>['places'][number]
export type SheetBody = paths['/api/policy']['put']['requestBody']['content']['application/json']
export type SettingChange = AnswerTo<'/api/setting-changes', 'get'>['changes'][number]

/** The highest amount that the API takes, in the smallest unit of a currency. */
const MAX_AMOUNT = 10_000_000_000_000
export const isAmount = (read: number | TwoAmounts | null): read is number =>
  typeof read === 'number' && read <= MAX_AMOUNT

/** An amount as it stands in a gap of the sheet: without its currency, and without decimals that say nothing. */
export const gapAmount = (amount: number | null, currency: string, locale: RegionalLocale): string =>
  amount === null ? '' : limitParts(amount, currency, locale).figures
