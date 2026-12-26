import type { FastifyInstance } from 'fastify'
import { memberOf } from '../business/ids.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError, refusal } from '../errors.ts'
import { accountingOf } from '../settings/service.ts'
import { rateFor } from './rates.ts'

/** Adds the routes of exchange rates. */
export async function rateRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  app.get<{ Querystring: { currency: string; day: string } }>(
    '/api/exchange-rates',
    {
      config: { access: 'member' },
      schema: {
        summary: 'What one unit of a currency was officially worth on a day, in the currency of the company',
        querystring: {
          type: 'object',
          additionalProperties: false,
          required: ['currency', 'day'],
          properties: {
            currency: { type: 'string', pattern: '^[A-Z]{3}$' },
            day: { type: 'string', format: 'date' },
          },
        },
        response: {
          200: {
            description: 'The rate, the day that it was published for and who published it',
            type: 'object',
            required: ['rate', 'day', 'source'],
            properties: {
              rate: { type: 'string' },
              day: { type: 'string', format: 'date' },
              source: { type: 'string', enum: ['same', 'ecb', 'ec-monthly'] },
            },
          },
          404: refusal('RATE_UNKNOWN'),
        },
      },
    },
    async (request) => {
      const { currency, day } = request.query
      const { companyId } = memberOf(request)
      return withCompany(deps.db, companyId, async (tx) => {
        const company = await accountingOf(tx, deps, companyId)
        if (currency === company.currency) return { rate: '1', day, source: 'same' }
        const rate = await rateFor(tx, { from: currency, to: company.currency, day })
        if (rate === null) throw new ApiError(404, 'RATE_UNKNOWN')
        return rate
      })
    },
  )
}
