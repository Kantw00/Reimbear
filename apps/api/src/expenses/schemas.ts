import { HIGHEST_TAX_RATE } from '@reimbear/core'
import { uuid } from '../id-schema.ts'
import { measured, shownHundredths } from '../mileage/schemas.ts'
import { ask, comparedByPolicy, policy, sentFacts, shownFacts } from '../policy/answer-schemas.ts'
import { FACT_NAMES, READ_FIELDS } from '../reading/fields.ts'
import { comparedRate } from '../settings/schemas.ts'
import { MAX_AMOUNT } from './money.ts'

// The JSON schemas of the routes of expenses. Those of bodies and queries are closed.

const closed = (properties: Record<string, object>, required: readonly string[] = Object.keys(properties)) => ({
  type: 'object',
  additionalProperties: false,
  required,
  properties,
})
/** An answer that always holds each of its properties. */
const answer = (properties: Record<string, object>, others: Record<string, object> = {}) => ({
  type: 'object',
  required: Object.keys(properties),
  properties: { ...properties, ...others },
})
const list = (items: object) => ({ type: 'array', items })
const orNull = <T extends { type: string }>(schema: T) => ({ ...schema, type: [schema.type, 'null'] })

// PostgreSQL knows no year 0.
const day = { type: 'string', format: 'date', pattern: '^[12]' }
const text = { type: 'string' }
const integer = { type: 'integer' }
const line = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength })
/** In the smallest unit of a currency. */
const amount = (minimum: number) => ({ type: 'integer', minimum, maximum: MAX_AMOUNT })
/** The fields of a reading that can be doubtful, and the facts for the policy, which have the names of an expense. */
const readField = { type: 'string', enum: [...READ_FIELDS, ...FACT_NAMES] }

const parts = {
  spentOn: orNull(day),
  merchant: orNull(line(200)),
  merchantLatin: orNull(line(200)),
  note: orNull(line(500)),
  categoryId: orNull(uuid),
  projectId: orNull(uuid),
  country: orNull({ type: 'string', pattern: '^[A-Z]{2}$' }),
  currency: orNull({ type: 'string', pattern: '^[A-Z]{3}$' }),
  amount: orNull(amount(1)),
  /** Part of the amount. */
  tip: orNull(amount(0)),
  /** What the card was charged, in the currency of the company. */
  chargedAmount: orNull(amount(1)),
  /** What one unit of the currency was worth in that of the company: above zero, with up to ten decimals. */
  typedRate: orNull({ type: 'string', pattern: '^(?=.*[1-9])[0-9]{1,10}(\\.[0-9]{1,10})?$' }),
  /** Without `vat`, it is calculated from the rate, which is in hundredths of a percent. */
  lines: {
    ...list(
      closed(
        {
          vatRate: { type: 'integer', minimum: 0, maximum: HIGHEST_TAX_RATE },
          gross: amount(1),
          vat: orNull(amount(0)),
        },
        ['vatRate', 'gross'],
      ),
    ),
    maxItems: 10,
  },
  /** The taxes of another country, as printed. */
  taxes: {
    ...list(
      closed({ label: line(100), rate: orNull({ type: 'integer', minimum: 0, maximum: 100_000 }), amount: amount(0) }),
    ),
    maxItems: 10,
  },
  attendees: { ...list(line(100)), maxItems: 50 },
  receiptId: orNull(uuid),
  confirmedFields: { ...list(readField), uniqueItems: true },
  reportId: orNull(uuid),
  ...sentFacts(day),
}

export const idParams = { type: 'object', required: ['id'], properties: { id: uuid } }
export const newExpense = closed({ id: uuid, ...parts }, ['id'])
export const expenseChanges = closed({ version: { type: 'integer', minimum: 1 }, ...parts }, ['version'])
export const listQuery = closed(
  {
    report: { type: 'string', pattern: '^(none|open|[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12})$' },
    receipts: { type: 'boolean', description: 'Whether the receipts of these expenses are given too' },
    before: { type: 'string', maxLength: 200 },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
  },
  [],
)

const lines = list(answer({ vatRate: integer, gross: integer, vat: integer }))
const taxes = list(answer({ label: text, rate: orNull(integer), amount: integer }))
const stored = {
  id: uuid,
  version: integer,
  kind: { type: 'string', enum: ['purchase', 'mileage', 'reversal'] },
  reportId: orNull(uuid),
  spentOn: orNull(text),
  datePrinted: orNull(text),
  merchant: orNull(text),
  merchantLatin: orNull(text),
  note: orNull(text),
  categoryId: orNull(uuid),
  projectId: orNull(uuid),
  country: orNull(text),
  currency: orNull(text),
  currencyDigits: orNull(integer),
  amount: orNull(integer),
  tip: orNull(integer),
  companyAmount: orNull(integer),
  rate: orNull(text),
  rateSource: { type: ['string', 'null'], enum: ['same', 'ecb', 'ec-monthly', 'card', 'typed', null] },
  rateDay: orNull(text),
  receiptId: orNull(uuid),
  confirmedFields: list(text),
  attendees: list(text),
  ...shownFacts,
  lines,
  taxes,
  /** Of an expense of kind `mileage`, which its own route changes. */
  trip: {
    ...answer(
      { vehicleId: uuid, from: text, to: text, metres: integer, measured },
      { hundredthsOfMile: shownHundredths },
    ),
    type: ['object', 'null'],
  },
  wasSent: { type: 'boolean', description: 'Whether it was ever submitted. Deleting it then keeps what was sent' },
  missing: {
    ...list(text),
    description:
      'The fields without which it cannot be sent, those that a rule of the policy which blocks needs included',
  },
  findings: list({
    type: 'object',
    required: ['kind', 'level', 'otherExpenseId', 'explanation'],
    properties: {
      kind: text,
      level: { type: 'string', enum: ['warn', 'block'] },
      /** For the flags of a reading: the fields that they are about, with what was read and what was sent. */
      detail: {
        type: 'object',
        required: ['fields'],
        properties: {
          fields: list(answer({ field: text, read: orNull(text), sent: text })),
          official: comparedRate,
          policy: comparedByPolicy,
        },
      },
      /** Null in a duplicate: someone else has the other expense. */
      otherExpenseId: orNull(uuid),
      explanation: orNull(text),
    },
  }),
  policy,
  ask,
}
export const expense = answer(stored)
export const changedExpense = answer({
  ...stored,
  /** What a change of country, of amount or of currency took away. */
  dropped: {
    ...answer({ lines, taxes, chargedAmount: orNull(integer), typedRate: orNull(text) }),
    type: ['object', 'null'],
  },
})
/** Without its pages, its size and its name, which only the page of an expense shows. */
const receipt = answer({
  id: uuid,
  receivedAt: { type: 'string', format: 'date-time' },
  preview: answer({ state: { type: 'string', enum: ['pending', 'ready', 'failed'] } }),
  reading: {
    ...answer({
      state: { type: 'string', enum: ['waiting', 'running', 'done', 'failed'] },
      reason: orNull(text),
      fields: { type: ['object', 'null'], additionalProperties: true },
    }),
    type: ['object', 'null'],
  },
})
const page = answer({ expenses: list(expense), next: orNull(text) })
export const expenses = {
  ...page,
  properties: { ...page.properties, receipts: { ...list(receipt), description: 'When `receipts` asks for them' } },
}
