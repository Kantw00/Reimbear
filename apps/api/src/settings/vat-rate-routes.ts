import { HIGHEST_TAX_RATE } from '@reimbear/core'
import { and, asc, eq, gte, isNull, lte, or } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { SETTINGS } from '../auth/person-limits.ts'
import { memberOf, notFound } from '../business/ids.ts'
import type { Tx } from '../db/client.ts'
import { vatRate } from '../db/expense-schema.ts'
import { recordSettingChange } from '../db/setting-changes.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError, refusal } from '../errors.ts'
import { uuid } from '../id-schema.ts'
import { changeSettings, wasMadeBy } from './change.ts'
import { answer, closed, day, type IdParams, idParams, lineOf, listOf, noContent, nullable, text } from './schemas.ts'
import { accountingOf, vatRatesFor } from './service.ts'

const LABEL_LENGTH = 100

type State = { rate: number; label: string; from: string; until: string | null }

const rate = { type: 'integer', minimum: 0, maximum: HIGHEST_TAX_RATE }
const ownRate = answer({ id: text, rate: { type: 'integer' }, label: text, from: text, until: nullable(text) })

export function vatRateRoutes(app: FastifyInstance, deps: Deps): void {
  app.get<{ Querystring: { day: string } }>(
    '/api/vat-rates',
    {
      config: { access: 'member' },
      schema: {
        summary: 'Reads the VAT rates of a day: those of the country, null when they are not known, and its own',
        querystring: closed({ day }, ['day']),
        response: {
          200: answer({
            country: nullable(answer({ standard: { type: 'integer' }, reduced: listOf({ type: 'integer' }) })),
            own: listOf(ownRate),
            ownOnOtherDays: listOf(ownRate),
          }),
        },
      },
    },
    async (request) => {
      const { companyId } = memberOf(request)
      const { day } = request.query
      return withCompany(deps.db, companyId, async (tx) => {
        const { country } = await vatRatesFor(tx, await accountingOf(tx, deps, companyId), day)
        const rows = await tx
          .select()
          .from(vatRate)
          .where(eq(vatRate.companyId, companyId))
          .orderBy(asc(vatRate.rate), asc(vatRate.fromDay))
        // Days written YYYY-MM-DD sort as texts.
        const isInForce = ({ from, until }: State) => from <= day && (until === null || day <= until)
        const all = rows.map((row) => ({ id: row.id, ...stateOf(row) }))
        return { country, own: all.filter(isInForce), ownOnOtherDays: all.filter((each) => !isInForce(each)) }
      })
    },
  )

  app.post<{ Body: { id: string; rate: number; label: string; from: string; until?: string | null } }>(
    '/api/vat-rates',
    {
      config: { access: 'report.review', personLimit: SETTINGS },
      schema: {
        summary: 'Adds a VAT rate of the company, beside those of its country, from a day and up to another if any',
        body: closed({ id: uuid, rate, label: text, from: day, until: nullable(day) }, ['id', 'rate', 'label', 'from']),
        response: {
          200: answer({ id: text }),
          201: answer({ id: text }),
          403: refusal('FORBIDDEN'),
          409: refusal('ID_ALREADY_USED', 'RATE_EXISTS'),
        },
      },
    },
    async (request, reply) => {
      const member = memberOf(request)
      const { companyId, userId: actorId } = member
      const { rate, from, until = null } = request.body
      const id = request.body.id.toLowerCase()
      const after: State = { rate, label: lineOf(request.body.label, LABEL_LENGTH), from, until }
      if (until !== null && until < from) throw new ApiError(400, 'INVALID_REQUEST')
      const isNew = await changeSettings(
        deps,
        member,
        (may) => may('report.review'),
        async (tx) => {
          const isThere = (await rowOf(tx, companyId, id)) !== undefined
          if (await wasMadeBy(tx, member, { area: 'vat-rate', id, isThere })) return false
          await requireNoOverlap(tx, companyId, after)
          await tx.insert(vatRate).values({ id, companyId, rate, label: after.label, fromDay: from, untilDay: until })
          const change = { companyId, actorId, area: 'vat-rate', targetId: id, before: null, after } as const
          await recordSettingChange(tx, deps, change)
          return true
        },
      )
      return reply.code(isNew ? 201 : 200).send({ id })
    },
  )

  app.delete<IdParams>(
    '/api/vat-rates/:id',
    {
      config: { access: 'report.review', personLimit: SETTINGS },
      schema: {
        summary: 'Removes a VAT rate of the company',
        params: idParams,
        response: { 204: noContent, 403: refusal('FORBIDDEN'), 404: refusal('NOT_FOUND') },
      },
    },
    async (request, reply) => {
      const member = memberOf(request)
      const { companyId, userId: actorId } = member
      await changeSettings(
        deps,
        member,
        (may) => may('report.review'),
        async (tx) => {
          const row = await rowOf(tx, companyId, request.params.id)
          if (!row) throw notFound()
          await tx.delete(vatRate).where(and(eq(vatRate.companyId, companyId), eq(vatRate.id, row.id)))
          const before = stateOf(row)
          const change = { companyId, actorId, area: 'vat-rate', targetId: row.id, before, after: null } as const
          await recordSettingChange(tx, deps, change)
        },
      )
      return reply.code(204).send()
    },
  )
}

function stateOf({ rate, label, fromDay, untilDay }: typeof vatRate.$inferSelect): State {
  return { rate, label, from: fromDay, until: untilDay }
}

async function rowOf(tx: Tx, companyId: string, id: string) {
  const [row] = await tx
    .select()
    .from(vatRate)
    .where(and(eq(vatRate.companyId, companyId), eq(vatRate.id, id)))
  return row
}

/** The database refuses only two that start on the same day. A rate that is there twice on a day has two labels. */
async function requireNoOverlap(tx: Tx, companyId: string, { rate, from, until }: State): Promise<void> {
  const overlapping = await tx
    .select({ id: vatRate.id })
    .from(vatRate)
    .where(
      and(
        eq(vatRate.companyId, companyId),
        eq(vatRate.rate, rate),
        until === null ? undefined : lte(vatRate.fromDay, until),
        or(isNull(vatRate.untilDay), gte(vatRate.untilDay, from)),
      ),
    )
  if (overlapping.length > 0) throw new ApiError(409, 'RATE_EXISTS')
}
