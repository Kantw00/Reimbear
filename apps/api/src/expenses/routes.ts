import type { FastifyInstance } from 'fastify'
import { memberOf } from '../business/ids.ts'
import type { Deps } from '../deps.ts'
import { limitReached, refusal } from '../errors.ts'
import { shownDistance } from '../mileage/distance.ts'
import { measuredOf } from '../mileage/measured.ts'
import type { ExpenseInput } from './content.ts'
import * as schemas from './schemas.ts'
import { changeExpense, createExpense, deleteExpense, listExpenses, readExpense } from './service.ts'
import type { ExpenseView } from './view.ts'

const NOT_FOUND = refusal('NOT_FOUND')

const CONTENT_REFUSALS = refusal(
  'LINES_DO_NOT_ADD_UP',
  'TAXES_TOO_HIGH',
  'TAXES_IN_WRONG_PLACE',
  'DATE_IN_FUTURE',
  'UNKNOWN_COUNTRY',
  'UNKNOWN_CITY',
  'UNKNOWN_CURRENCY',
  'UNKNOWN_CATEGORY',
  'UNKNOWN_PROJECT',
  'UNKNOWN_RECEIPT',
  'UNKNOWN_REPORT',
  'REPORT_FULL',
)

/** Adds the routes of expenses. */
export async function expenseRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const config = { access: 'expense.create' } as const

  app.get<{ Querystring: { report?: string; receipts?: boolean; before?: string; limit: number } }>(
    '/api/expenses',
    {
      config,
      schema: {
        summary: 'Lists the expenses of the person: all, those in no report, or those of one report',
        description: 'With `open` as the report, those that are still with the person: in no report, or in a draft.',
        querystring: schemas.listQuery,
        response: { 200: schemas.expenses },
      },
    },
    async (request) => {
      const { expenses, ...rest } = await listExpenses(deps, memberOf(request), request.query)
      return { expenses: expenses.map(answerOf), ...rest }
    },
  )

  app.post<{ Body: ExpenseInput & { id: string } }>(
    '/api/expenses',
    {
      config,
      schema: {
        summary: 'Creates an expense, of which any part can be missing until it is submitted',
        body: schemas.newExpense,
        response: {
          200: schemas.expense,
          201: schemas.expense,
          409: refusal('ID_ALREADY_USED', 'REPORT_NOT_DRAFT', 'REPORT_IS_SINGLE', 'TOO_MANY_UNSENT_EXPENSES'),
          422: CONTENT_REFUSALS,
          429: limitReached('TOO_MANY_NEW_EXPENSES'),
        },
      },
    },
    async (request, reply) => {
      const { created, view } = await createExpense(deps, memberOf(request), request.body)
      return reply.code(created === 'created' ? 201 : 200).send(answerOf(view))
    },
  )

  app.get<{ Params: { id: string } }>(
    '/api/expenses/:id',
    {
      config,
      schema: {
        summary: 'Reads an expense of the person',
        params: schemas.idParams,
        response: { 200: schemas.expense, 404: NOT_FOUND },
      },
    },
    async (request) => answerOf(await readExpense(deps, memberOf(request), request.params.id)),
  )

  app.patch<{ Params: { id: string }; Body: ExpenseInput & { version: number } }>(
    '/api/expenses/:id',
    {
      config,
      schema: {
        summary: 'Changes an expense whose report is a draft. Of a trip, only what does not follow from the trip',
        params: schemas.idParams,
        body: schemas.expenseChanges,
        response: {
          200: schemas.changedExpense,
          404: NOT_FOUND,
          409: refusal('REPORT_NOT_DRAFT', 'REPORT_IS_SINGLE', 'CHANGED_MEANWHILE'),
          422: CONTENT_REFUSALS,
        },
      },
    },
    async (request) => {
      const changed = await changeExpense(deps, memberOf(request), request.params.id, request.body)
      return { ...answerOf(changed), dropped: changed.dropped }
    },
  )

  app.delete<{ Params: { id: string } }>(
    '/api/expenses/:id',
    {
      config,
      schema: {
        summary: 'Deletes an expense with its receipt, or withdraws it if it was ever submitted',
        params: schemas.idParams,
        response: {
          204: { type: 'null', description: 'Done' },
          404: NOT_FOUND,
          409: refusal('REPORT_NOT_DRAFT', 'CHANGED_MEANWHILE'),
        },
      },
    },
    async (request, reply) => {
      await deleteExpense(deps, memberOf(request), request.params.id)
      return reply.code(204).send()
    },
  )
}

/** The schema of the answer leaves out the columns that it does not name. */
function answerOf({ row, lines, taxes, trip, missing, findings, policy, ask }: ExpenseView) {
  const way = trip && {
    vehicleId: trip.vehicleId,
    from: trip.fromPlace,
    to: trip.toPlace,
    ...shownDistance(trip),
    measured: measuredOf(trip),
  }
  return { ...row, lines, taxes, trip: way, wasSent: row.lockedAt !== null, missing, findings, policy, ask }
}
