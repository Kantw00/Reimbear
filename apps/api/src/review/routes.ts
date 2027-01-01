import { HIGHEST_TAX_RATE } from '@reimbear/core'
import type { FastifyInstance } from 'fastify'
import { CORRECTIONS } from '../auth/person-limits.ts'
import { memberOf } from '../business/ids.ts'
import { expense, report, ruleFinding } from '../db/expense-schema.ts'
import type { Deps } from '../deps.ts'
import { ApiError, refusal } from '../errors.ts'
import { uuid } from '../id-schema.ts'
import { shownHundredths } from '../mileage/schemas.ts'
import { noteOf } from '../mileage/texts.ts'
import { comparedByPolicy, policy, ruleOfPolicy } from '../policy/answer-schemas.ts'
import {
  amount,
  answer,
  closed,
  comparedRate,
  day,
  flag,
  type IdParams,
  idParams,
  level,
  listOf,
  nullable,
  text,
} from '../settings/schemas.ts'
import { BOOKING_PROBLEMS } from './booking.ts'
import { type Correction, correctExpense } from './correction.ts'
import { foreignTaxes } from './foreign-taxes.ts'
import { reverseReport } from './reverse.ts'
import { completeReviews, REVIEW_REFUSALS, returnReport, type Seen } from './service.ts'
import { DOUBTED_FIELDS, listReview, type ReviewFilter } from './table.ts'

const config = { access: 'report.review' } as const

const version = { type: 'integer', minimum: 1 }
/** An empty one is refused with a code of its own. */
const reason = { type: 'string', maxLength: 1000 }
const percent = { type: 'integer', minimum: 0, maximum: 100 }
const vatRate = { type: 'integer', minimum: 0, maximum: HIGHEST_TAX_RATE, description: 'In hundredths of a percent' }
const days = { from: day, to: day }

const number = { type: 'integer' }
const named = answer({ id: text, name: text })
const problems = listOf({ type: 'string', enum: [...BOOKING_PROBLEMS] })
const state = { type: 'string', enum: report.state.enumValues }

const changedField = answer({ field: text, read: nullable(text), sent: text })
const finding = answer(
  {
    kind: { type: 'string', enum: ruleFinding.kind.enumValues },
    level,
    rule: nullable(
      answer(
        { kind: text, level },
        {
          ...{ category: nullable(text), max: number, above: number, currency: text, days: number },
          ...ruleOfPolicy,
        },
      ),
    ),
    otherExpenseId: { ...nullable(text), description: 'The other expense of a duplicate, once it was sent' },
    explanation: nullable(text),
  },
  { detail: answer({ fields: listOf(changedField) }, { official: comparedRate, policy: comparedByPolicy }) },
)

const booked = {
  ...answer({
    gross: number,
    vat: number,
    recoverable: number,
    percent: number,
    account: nullable(text),
    accountName: nullable(text),
    vatAccount: nullable(text),
    vatAccountName: nullable(text),
  }),
  description: 'In the currency of the company: as it was booked, or as it would be now',
}
const line = answer({
  position: number,
  vatRate: number,
  gross: number,
  vat: number,
  account: nullable(text),
  vatAccount: nullable(text),
  recoveryPercent: nullable(number),
  booked,
  problems,
})
const row = answer({
  report: answer(
    {
      id: text,
      number,
      title: text,
      single: flag,
      state,
      version: number,
      reversesId: nullable(text),
      reversed: { ...flag, description: 'Whether another report takes this one back, wherever that one is' },
      submittedAt: nullable({ type: 'string', format: 'date-time' }),
      expenses: { ...number, description: 'Of the whole report, also those that the filter or the page leaves out' },
      amount: { ...number, description: 'What all of them come to, in the currency of the company' },
    },
    {
      sentAsPrinted: {
        ...flag,
        description:
          'There, and true, when the company kept its taxes as printed as the report was sent. Nobody was asked for a rate: where all lines of a purchase have 0, its rate is not known',
      },
    },
  ),
  owner: answer({ userId: text, name: text }),
  id: text,
  version: number,
  kind: { type: 'string', enum: expense.kind.enumValues },
  spentOn: nullable(text),
  merchant: nullable(text),
  merchantLatin: nullable(text),
  note: nullable(text),
  trip: nullable(answer({ from: text, to: text, metres: number }, { hundredthsOfMile: shownHundredths })),
  country: nullable(text),
  currency: nullable(text),
  currencyDigits: nullable(number),
  amount: nullable(number),
  companyAmount: nullable(number),
  rate: nullable(text),
  rateSource: { ...nullable(text), enum: [...expense.rateSource.enumValues, null] },
  rateDay: nullable(text),
  receiptId: nullable(text),
  category: nullable(named),
  project: nullable(named),
  taxes: listOf(answer({ label: text, rate: nullable(number), amount: number })),
  findings: listOf(finding),
  policy,
  doubts: { ...listOf({ type: 'string', enum: [...DOUBTED_FIELDS] }), description: 'What the reading was not sure of' },
  lines: listOf(line),
})

const foreignTax = answer({
  country: nullable(text),
  currency: nullable(text),
  currencyDigits: nullable(number),
  label: text,
  rate: nullable(number),
  amount: number,
  expenses: number,
  inUnion: { ...flag, description: 'Whether the refund procedure of the European Union covers it' },
})

/** Adds the routes of the review by the accountant. */
export async function reviewRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  app.get<{ Querystring: ReviewFilter & { before?: string; limit: number } }>(
    '/api/review',
    {
      config,
      schema: {
        summary: 'Lists the expenses of the reports that were sent, from the report that was sent last',
        querystring: closed({
          state: { type: 'string', enum: report.state.enumValues.filter((each) => each !== 'draft') },
          person: uuid,
          ...days,
          before: text,
          limit: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
        }),
        response: {
          200: answer({
            expenses: listOf(row),
            totals: {
              ...answer({ expenses: number, amount: number, currency: text }),
              description: 'Of all that the filter finds, and not of this page alone',
            },
            next: nullable(text),
          }),
          400: refusal('INVALID_REQUEST'),
        },
      },
    },
    async (request) => {
      requirePeriod(request.query)
      return listReview(deps, memberOf(request).companyId, request.query)
    },
  )

  app.get<{ Querystring: { from?: string; to?: string } }>(
    '/api/review/foreign-taxes',
    {
      config,
      schema: {
        summary: 'Adds up the taxes paid in other countries, by country, currency, label and rate',
        querystring: closed(days),
        response: { 200: answer({ taxes: listOf(foreignTax) }), 400: refusal('INVALID_REQUEST') },
      },
    },
    async (request) => {
      requirePeriod(request.query)
      return foreignTaxes(deps, memberOf(request).companyId, request.query)
    },
  )

  app.patch<IdParams & { Body: Correction }>(
    '/api/review/expenses/:id',
    {
      config: { ...config, personLimit: CORRECTIONS },
      schema: {
        summary: 'Changes how an expense of an approved report is booked, and never its amount',
        params: idParams,
        body: closed(
          {
            version,
            categoryId: uuid,
            projectId: nullable(uuid),
            lines: {
              ...listOf(
                closed(
                  {
                    vatRate,
                    gross: { ...amount, minimum: -amount.maximum, description: 'Of the sign of the amount' },
                    vat: { ...nullable(amount), description: 'Without it, it is calculated from the rate' },
                    account: nullable(text),
                    vatAccount: nullable(text),
                    recoveryPercent: nullable(percent),
                  },
                  ['vatRate', 'gross'],
                ),
              ),
              minItems: 1,
              maxItems: 10,
              description: 'All the lines. Where a line says nothing of its accounts, the category decides',
            },
          },
          ['version'],
        ),
        response: {
          200: row,
          400: refusal('INVALID_REQUEST'),
          403: refusal('FORBIDDEN'),
          404: refusal('NOT_FOUND'),
          409: refusal('REPORT_NOT_APPROVED', 'CHANGED_MEANWHILE'),
          422: refusal('LINES_DO_NOT_ADD_UP', 'TAXES_IN_WRONG_PLACE', 'UNKNOWN_CATEGORY', 'UNKNOWN_PROJECT'),
        },
      },
    },
    async (request) => correctExpense(deps, memberOf(request), request.params.id, request.body),
  )

  app.post<{ Body: { reports: Seen[] } }>(
    '/api/review/complete',
    {
      config,
      schema: {
        summary: 'Books approved reports, each on its own, and says for each why it was not',
        body: closed(
          {
            reports: { ...listOf(closed({ id: uuid, version }, ['id', 'version'])), minItems: 1, maxItems: 100 },
          },
          ['reports'],
        ),
        response: {
          200: answer({
            results: listOf(
              answer({
                id: text,
                code: { ...nullable(text), enum: [...REVIEW_REFUSALS, null] },
                lines: {
                  ...listOf(answer({ expenseId: text, position: number, problems })),
                  description: 'The lines that cannot be booked',
                },
              }),
            ),
          }),
          400: refusal('INVALID_REQUEST'),
          403: refusal('FORBIDDEN'),
        },
      },
    },
    async (request) => ({ results: await completeReviews(deps, memberOf(request), request.body.reports) }),
  )

  app.post<IdParams & { Body: { version: number; reason: string } }>(
    '/api/review/:id/return',
    {
      config,
      schema: {
        summary: 'Gives an approved report back to its owner, with a reason',
        params: idParams,
        body: closed({ version, reason }, ['version', 'reason']),
        response: {
          200: answer({ state, version: number }),
          400: refusal('INVALID_REQUEST'),
          403: refusal('FORBIDDEN'),
          404: refusal('NOT_FOUND'),
          409: refusal('REPORT_NOT_APPROVED', 'CHANGED_MEANWHILE'),
          422: refusal('REASON_REQUIRED'),
        },
      },
    },
    async (request) => {
      const { version, reason } = request.body
      return returnReport(deps, memberOf(request), { id: request.params.id, version }, requiredReason(reason))
    },
  )

  const reversal = answer({ reportId: text })
  app.post<IdParams & { Body: { id: string; reason: string } }>(
    '/api/review/:id/reverse',
    {
      config,
      schema: {
        summary: 'Takes back a reviewed report with a new one that holds the negative of each expense',
        params: idParams,
        body: closed({ id: uuid, reason }, ['id', 'reason']),
        response: {
          200: { ...reversal, description: 'The same request was made before' },
          201: { ...reversal, description: 'The report is reversed' },
          400: refusal('INVALID_REQUEST'),
          403: refusal('FORBIDDEN'),
          404: refusal('NOT_FOUND'),
          409: refusal('ID_ALREADY_USED', 'ALREADY_REVERSED', 'NOT_REVIEWED', 'IS_A_REVERSAL'),
          422: refusal('REASON_REQUIRED'),
        },
      },
    },
    async (request, reply) => {
      const { id, reason } = request.body
      const input = { reportId: request.params.id, id, reason: requiredReason(reason) }
      const { created, reportId } = await reverseReport(deps, memberOf(request), input)
      return reply.code(created === 'created' ? 201 : 200).send({ reportId })
    },
  )
}

function requiredReason(reason: string): string {
  if (reason.trim() === '') throw new ApiError(422, 'REASON_REQUIRED')
  return noteOf(reason)
}

function requirePeriod({ from, to }: { from?: string; to?: string }): void {
  if (from !== undefined && to !== undefined && from > to) throw new ApiError(400, 'INVALID_REQUEST')
}
