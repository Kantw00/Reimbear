import { can } from '@reimbear/core'
import type { Member } from '../auth/guard.ts'
import { parseName } from '../auth/names.ts'
import { ApiError } from '../errors.ts'
import { uuid } from '../id-schema.ts'

// What the schemas of the settings routes share, and the checks that a schema cannot make.

/** The highest amount that the database takes for an expense, in the smallest unit of a currency. */
export const MAX_AMOUNT = 10_000_000_000_000

export const day = { type: 'string', format: 'date', pattern: '^[12]' } as const
export const amount = { type: 'integer', minimum: 0, maximum: MAX_AMOUNT } as const
export const level = { type: 'string', enum: ['warn', 'block'] } as const
export const text = { type: 'string' } as const
export const flag = { type: 'boolean' } as const

export const nullable = <T extends object>(schema: T) => ({ ...schema, nullable: true })

/** An object that has nothing else than these properties. */
export const closed = (properties: Record<string, object>, required: readonly string[] = []) => ({
  type: 'object',
  additionalProperties: false,
  properties,
  required,
})

/** An answer that always has these properties, and sometimes the `optional` ones. */
export const answer = (properties: Record<string, object>, optional: Record<string, object> = {}) => ({
  type: 'object',
  properties: { ...properties, ...optional },
  required: Object.keys(properties),
})

/** The official rate of exchange that an amount was compared with. */
export const comparedRate = {
  ...answer({
    rate: { type: 'string' },
    day: { type: 'string', format: 'date' },
    source: { type: 'string', enum: ['ecb', 'ec-monthly'] },
  }),
  description:
    'For charged-far-from-rate: the official rate of exchange that was compared. That of the European Central Bank ' +
    '(ecb) is of its day, that of the European Commission (ec-monthly) of the month that begins on its day',
}

export const listOf = (items: object) => ({ type: 'array', items })
export const idParams = closed({ id: uuid }, ['id'])
export const noContent = { type: 'null', description: 'Done' } as const

export type IdParams = { Params: { id: string } }

/** Reads a text of one line that a person typed, as a name is read. Throws 400 `INVALID_REQUEST` for any other. */
export function lineOf(value: string, maxLength: number): string {
  const line = parseName(value)
  if (line === null || [...line].length > maxLength) throw new ApiError(400, 'INVALID_REQUEST')
  return line
}

/** The same for a text that can be removed with null, or left out of the request. */
export function optionalLine<T extends string | null | undefined>(value: T, maxLength: number): T {
  return typeof value === 'string' ? (lineOf(value, maxLength) as T) : value
}

/** Whether a person sees account numbers, and how the VAT is recovered. */
export function seesAccounts({ roles }: Member): boolean {
  return can(roles, 'report.review') || can(roles, 'settings.manage')
}
