import type { ReadFacts, ReceiptFields } from '@reimbear/reading'

// What a reading can be unsure of, by the names under which a person confirms it.

export const READ_FIELDS = [
  'merchant',
  'country',
  'date',
  'total',
  'currency',
  'taxes',
  'tip',
  'kind',
] as const satisfies readonly (keyof ReceiptFields)[]

/** These wait for an answer only where a rule of the policy goes by them. */
export const FACT_NAMES = [
  'meal',
  'city',
  'nights',
  'travelsBy',
  'fromCity',
  'toCity',
  'bookedOn',
  'departsOn',
] as const satisfies readonly (keyof ReadFacts)[]
