import type { FastifyInstance, FastifyReply } from 'fastify'
import { memberOf } from '../business/ids.ts'
import type { Deps } from '../deps.ts'
import { refusal } from '../errors.ts'
import { uuid } from '../id-schema.ts'
import { answer, closed, day, flag, type IdParams, idParams, listOf, nullable, text } from '../settings/schemas.ts'
import { createExport, exportFile, exportReceipts, listExports, readyExports } from './service.ts'

const EXPORTERS = { access: 'export.create' } as const

const FOREIGN_ACCOUNTS = 'With `FEC_ACCOUNT_INVALID`, `accounts` lists those that do not start with three digits'

const whole = { type: 'integer' } as const
const person = answer({ userId: text, name: text })
const time = { type: 'string', format: 'date-time' } as const
const file = { schema: { type: 'string', format: 'binary' } } as const

const shownExport = answer({
  id: text,
  number: whole,
  entryCount: whole,
  firstEntry: whole,
  lastEntry: whole,
  total: { ...whole, description: 'In the smallest unit of `currency`' },
  createdBy: person,
  createdAt: time,
})

const readyReport = answer({
  id: text,
  number: whole,
  title: text,
  owner: person,
  isReversal: { ...flag, description: 'Whether it takes back an earlier report' },
  expenses: { ...whole, description: 'How many expenses it has, each of which becomes an entry' },
  total: whole,
  reviewedAt: time,
})

const readyMonth = answer({
  month: { ...text, description: 'Written YYYY-MM: the month of the review, which is that of the entries' },
  total: whole,
  reports: listOf(readyReport),
})

const numbers = answer({ number: whole, firstEntry: whole, lastEntry: whole })

/** Adds the routes of the exports to accounting. */
export async function exportRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  app.get<{ Querystring: { before?: string; limit: number } }>(
    '/api/exports',
    {
      config: EXPORTERS,
      schema: {
        summary: 'Lists the exports to accounting, from the latest',
        querystring: closed({ before: text, limit: { type: 'integer', minimum: 1, maximum: 100, default: 50 } }),
        response: {
          200: answer({ currency: text, exports: listOf(shownExport), next: nullable(text) }),
          400: refusal('INVALID_REQUEST'),
        },
      },
    },
    async (request) => listExports(deps, memberOf(request).companyId, request.query),
  )

  app.get(
    '/api/exports/ready',
    {
      config: EXPORTERS,
      schema: {
        summary: 'Lists the reviewed reports that can be exported, by month',
        response: { 200: answer({ currency: text, months: listOf(readyMonth) }) },
      },
    },
    async (request) => readyExports(deps, memberOf(request).companyId),
  )

  app.post<{ Body: { id: string; reportIds: string[] } }>(
    '/api/exports',
    {
      config: EXPORTERS,
      schema: {
        summary:
          'Exports reviewed reports, at most 1,000 with 5,000 expenses: each expense gets the number of its entry',
        body: closed({ id: uuid, reportIds: { type: 'array', minItems: 1, items: uuid } }, ['id', 'reportIds']),
        response: {
          200: { ...numbers, description: 'The same request was made before' },
          201: { ...numbers, description: 'The reports are exported' },
          400: refusal('INVALID_REQUEST'),
          403: refusal('FORBIDDEN'),
          404: refusal('NOT_FOUND'),
          409: refusal('ID_ALREADY_USED', 'ALREADY_EXPORTED'),
          422: {
            ...refusal(
              'UNKNOWN_REPORT',
              'NOT_REVIEWED',
              'TOO_MANY',
              'ACCOUNTING_SETTINGS_MISSING',
              'FEC_ACCOUNT_INVALID',
            ),
            description: `For a company in France, nothing is exported while a FEC could not name an account. ${FOREIGN_ACCOUNTS}`,
          },
        },
      },
    },
    async (request, reply) => {
      const { created, numbers } = await createExport(deps, memberOf(request), request.body)
      return reply.code(created === 'created' ? 201 : 200).send(numbers)
    },
  )

  app.get<IdParams & { Querystring: { format: 'csv' | 'fec'; closingDate?: string } }>(
    '/api/exports/:id/file',
    {
      config: EXPORTERS,
      schema: {
        summary: 'Downloads the entries of an export, as a CSV file or as a French FEC',
        params: idParams,
        querystring: closed(
          {
            format: { type: 'string', enum: ['csv', 'fec'] },
            closingDate: { ...day, description: 'The end of the financial year, required for a FEC' },
          },
          ['format'],
        ),
        response: {
          200: { description: 'The file', content: { 'text/csv': file, 'text/plain': file } },
          400: refusal('INVALID_REQUEST'),
          404: refusal('NOT_FOUND'),
          422: {
            ...refusal(
              'FEC_ONLY_IN_FRANCE',
              'FEC_ONLY_IN_EUROS',
              'SIREN_MISSING',
              'CLOSING_DATE_MISSING',
              'FEC_ACCOUNT_INVALID',
            ),
            description: FOREIGN_ACCOUNTS,
          },
        },
      },
    },
    async (request, reply) => {
      const { name, type, content } = await exportFile(deps, memberOf(request), request.params.id, request.query)
      return attachment(reply, name).type(type).send(Buffer.from(content))
    },
  )

  app.get<IdParams>(
    '/api/exports/:id/receipts',
    {
      config: EXPORTERS,
      schema: {
        summary: 'Downloads the receipts of an export as a ZIP, each named by the number of its entry',
        params: idParams,
        response: {
          200: { description: 'The archive', content: { 'application/zip': file } },
          400: refusal('INVALID_REQUEST'),
          404: refusal('NOT_FOUND'),
        },
      },
    },
    async (request, reply) => {
      const { name, content } = await exportReceipts(deps, memberOf(request), request.params.id)
      return attachment(reply, name).type('application/zip').send(content)
    },
  )
}

/** `name` is made of digits, letters and hyphens only. */
function attachment(reply: FastifyReply, name: string): FastifyReply {
  return reply.headers({
    'content-disposition': `attachment; filename="${name}"`,
    'x-content-type-options': 'nosniff',
  })
}
