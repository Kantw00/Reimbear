import type { paths } from '@reimbear/api-types'
import { api } from '../../../api/client.ts'
import { codeOf } from '../../../api/errors.ts'
import { type Explanation, saidBefore } from '../../../expenses/saidBefore.ts'
import type { Explainable } from '../Report/reportData.ts'
import type { SendResult } from './reportRoutes.ts'

type Answer<Path extends keyof paths, Method extends keyof paths[Path]> = paths[Path][Method] extends {
  responses: { 200: { content: { 'application/json': infer Body } } }
}
  ? Body
  : never

export type Vehicle = Answer<'/api/vehicles', 'get'>['vehicles'][number]
export type VehicleKind = Vehicle['kind']
export type Option = Answer<'/api/mileage/options', 'get'>['options'][number]
export type Estimate = Answer<'/api/mileage/estimate', 'post'>
export type Category = Answer<'/api/categories', 'get'>['categories'][number]
export type Settings = Answer<'/api/accounting-settings', 'get'>
export type OwnRates = Answer<'/api/mileage/rates', 'get'>
export type Me = Answer<'/api/people/me', 'get'>
export type Expense = Answer<'/api/expenses/{id}', 'get'>

/** The measured way that a distance comes from, and whether it counts twice. */
type Measured = Pick<NonNullable<NonNullable<Expense['trip']>['measured']>, 'wayId' | 'bothWays'>

/** How far it is, there and back: in metres, or as it was typed in miles. */
export type SentDistance = { metres: number } | { hundredthsOfMile: number }

/** What the form holds of a trip. */
export type TripContent = TripFields & SentDistance

type TripFields = {
  spentOn: string
  vehicleId: string
  from: string
  to: string
  /** Null when nobody measured the way. The distance can be another one than what was measured. */
  measured: Measured | null
  note: string | null
  categoryId: string | null
  reportId: string | null
}

/** A trip as the server has it. */
export type StoredTrip = TripFields & {
  metres: number
  /** Only of a trip in miles. */
  hundredthsOfMile?: number
  /** With what was measured, there and back when it counts twice. */
  measured: (Measured & { metres: number }) | null
  id: string
  version: number
  amount: number | null
  currency: string | null
  /** Known of a trip that was read. One that was just saved for the first time was not. */
  wasSent?: boolean
  /** What was said of it when it was last sent, known of a trip that was read. */
  said?: Explanation[]
  /** What the rules of the company find in it. */
  findings?: Explainable['findings']
}

export type Refused = { code: string }

/** The trip of an expense, or null for a purchase. */
export function tripOf({ trip, spentOn, ...expense }: Expense): StoredTrip | null {
  if (trip === null || spentOn === null) return null
  const { id, version, note, categoryId, reportId, amount, currency, wasSent } = expense
  const { findings } = expense
  const said = saidBefore([expense])
  return { ...trip, id, version, spentOn, note, categoryId, reportId, amount, currency, wasSent, said, findings }
}

function isStored({ measured, ...content }: TripContent, stored: StoredTrip): boolean {
  if (measured?.wayId !== stored.measured?.wayId || measured?.bothWays !== stored.measured?.bothWays) return false
  return Object.entries(content).every(([key, value]) => value === stored[key as keyof StoredTrip])
}

/**
 * Saves a trip, and gives it as it is stored. The id is made by the page and stays the same when it tries again, so an
 * answer that was lost on the way makes no second expense: the server then gives what it has, which may be older than
 * the form.
 */
export async function saveTrip(
  id: string,
  content: TripContent,
  known: StoredTrip | null,
): Promise<StoredTrip | Refused> {
  let stored = known
  if (stored === null) {
    const { data, error, response } = await api.POST('/api/mileage', { body: { id, ...content } })
    if (error) return { code: codeOf(error) }
    if (response.status === 201) return data
    stored = data
  }
  if (isStored(content, stored)) return stored
  const { data, error } = await api.PATCH('/api/mileage/{expenseId}', {
    params: { path: { expenseId: stored.id } },
    body: { version: stored.version, ...content },
  })
  if (!error) return data
  // The answer to an earlier try can have been lost: then the change that is in the way is this one.
  const current = codeOf(error) === 'CHANGED_MEANWHILE' ? await readTrip(stored.id) : null
  return current && isStored(content, current) ? current : { code: codeOf(error) }
}

async function readTrip(id: string): Promise<StoredTrip | null> {
  const { data } = await api.GET('/api/expenses/{id}', { params: { path: { id } } })
  return data ? tripOf(data) : null
}

/** Sends the expense of a trip on its own. One that was already sent answers as the first time. */
export async function sendTrip({ id, version }: StoredTrip, explanations: Explanation[] = []): Promise<SendResult> {
  const { data, error } = await api.POST('/api/expenses/submit', {
    body: { expenses: [{ id, version }], explanations },
  })
  if (error) return { id, reportId: null, code: codeOf(error) }
  return data.results[0] ?? { id, reportId: null, code: 'UNKNOWN' }
}
