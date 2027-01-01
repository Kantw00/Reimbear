import type { ExpenseRule, Level } from '@reimbear/core'
import { and, asc, eq, isNull } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { SETTINGS } from '../auth/person-limits.ts'
import { memberOf, notFound } from '../business/ids.ts'
import type { Tx } from '../db/client.ts'
import { category, expenseRule } from '../db/expense-schema.ts'
import { recordSettingChange } from '../db/setting-changes.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError, refusal } from '../errors.ts'
import { uuid } from '../id-schema.ts'
import { followRule } from '../policy/changed.ts'
import { changeSettings, differences, tellApprovalRulesChanged, wasMadeBy } from './change.ts'
import { amount, answer, closed, type IdParams, idParams, level, listOf, noContent, nullable, text } from './schemas.ts'
import { accountingOf } from './service.ts'

type State = {
  kind: ExpenseRule['kind']
  categoryId: string | null
  amount: number | null
  days: number | null
  level: Level
}
type Body = { id: string; kind: ExpenseRule['kind']; level: Level } & Partial<{
  categoryId: string
  amount: number
  days: number
}>

/** What the person saw of the rule that they change or remove. */
type Seen = Partial<{ expectedAmount: number; expectedDays: number; expectedLevel: Level }>

const days = { type: 'integer', minimum: 1, maximum: 366 }

/**
 * Each one that is given has to be what the rule still says, else the answer is 409 `CHANGED_MEANWHILE`: somebody else
 * decided meanwhile, and this would undo it unseen.
 */
const seen = { expectedAmount: amount, expectedDays: days, expectedLevel: level }

/** Each kind of rule with what it needs, and nothing that it does not know. */
const ofKind = (kind: ExpenseRule['kind'], fields: Record<string, object>) => {
  const properties = { id: uuid, kind: { const: kind }, level, ...fields }
  return closed(properties, Object.keys(properties))
}
const body = {
  oneOf: [
    ofKind('limit', { categoryId: uuid, amount }),
    ofKind('receipt-required', { amount }),
    ofKind('max-delay', { days }),
    ofKind('duplicate', {}),
  ],
}

const ruleAnswer = answer({
  id: text,
  kind: { type: 'string', enum: ['limit', 'receipt-required', 'max-delay', 'duplicate'] },
  categoryId: nullable(text),
  amount: nullable({ type: 'integer' }),
  currency: text,
  days: nullable({ type: 'integer' }),
  level,
})

export function ruleRoutes(app: FastifyInstance, deps: Deps): void {
  app.get(
    '/api/rules',
    {
      config: { access: 'member' },
      schema: {
        summary: 'Lists the spending rules, from the oldest, with their amounts in the currency of the company',
        response: { 200: answer({ rules: listOf(ruleAnswer) }) },
      },
    },
    async (request) => {
      const { companyId } = memberOf(request)
      return withCompany(deps.db, companyId, async (tx) => {
        const { currency } = await accountingOf(tx, deps, companyId)
        const rows = await tx
          .select()
          .from(expenseRule)
          .where(eq(expenseRule.companyId, companyId))
          .orderBy(asc(expenseRule.createdAt), asc(expenseRule.id))
        return { rules: rows.map((row) => ({ id: row.id, currency, ...stateOf(row) })) }
      })
    },
  )

  app.post<{ Body: Body }>(
    '/api/rules',
    {
      config: { access: 'settings.manage', personLimit: SETTINGS },
      schema: {
        summary: 'Adds a spending rule: one of each kind, and one limit for each category',
        body,
        response: {
          200: answer({ id: text }),
          201: answer({ id: text }),
          403: refusal('FORBIDDEN'),
          409: refusal('ID_ALREADY_USED', 'RULE_EXISTS'),
          422: refusal('UNKNOWN_CATEGORY'),
        },
      },
    },
    async (request, reply) => {
      const member = memberOf(request)
      const { companyId, userId: actorId } = member
      const { kind, level, categoryId = null, amount = null, days = null } = request.body
      const id = request.body.id.toLowerCase()
      const after: State = { kind, categoryId, amount, days, level }
      const isNew = await changeSettings(
        deps,
        member,
        (may) => may('settings.manage'),
        async (tx) => {
          const isThere = (await rowOf(tx, companyId, id)) !== undefined
          if (await wasMadeBy(tx, member, { area: 'rule', id, isThere })) return false
          if (categoryId !== null) await requireCategory(tx, companyId, categoryId)
          const same = await tx
            .select({ id: expenseRule.id })
            .from(expenseRule)
            .where(
              and(
                eq(expenseRule.companyId, companyId),
                eq(expenseRule.kind, kind),
                categoryId === null ? isNull(expenseRule.categoryId) : eq(expenseRule.categoryId, categoryId),
              ),
            )
          if (same.length > 0) throw new ApiError(409, 'RULE_EXISTS')
          await tx.insert(expenseRule).values({ id, companyId, kind, categoryId, amount, days, level })
          const gone = await followRule(tx, companyId, { kind, categoryId }, 'added')
          if (level === 'block') await tellApprovalRulesChanged(tx, deps, member)
          await recordSettingChange(tx, deps, {
            ...{ companyId, actorId, area: 'rule', targetId: id },
            // Nothing was there under this id, by which the same request is known when it comes again.
            before: null,
            after: { ...after, ...gone },
          })
          return true
        },
      )
      return reply.code(isNew ? 201 : 200).send({ id })
    },
  )

  app.patch<IdParams & { Body: { amount?: number; days?: number; level?: Level } & Seen }>(
    '/api/rules/:id',
    {
      config: { access: 'settings.manage', personLimit: SETTINGS },
      schema: {
        summary:
          'Changes the amount, the days or the level of a rule, if it is still the expected one. Its kind and its ' +
          'category stay',
        params: idParams,
        body: { ...closed({ amount, days, level, ...seen }), minProperties: 1 },
        response: {
          200: ruleAnswer,
          403: refusal('FORBIDDEN'),
          404: refusal('NOT_FOUND'),
          409: refusal('CHANGED_MEANWHILE'),
        },
      },
    },
    async (request) => {
      const member = memberOf(request)
      const { companyId, userId: actorId } = member
      const sent = { amount: request.body.amount, days: request.body.days, level: request.body.level }
      return changeSettings(
        deps,
        member,
        (may) => may('settings.manage'),
        async (tx, { company }) => {
          const row = await rowOf(tx, companyId, request.params.id)
          if (!row) throw notFound()
          const current = stateOf(row)
          // A rule has an amount or days only when its kind does.
          if ((sent.amount !== undefined && row.amount === null) || (sent.days !== undefined && row.days === null)) {
            throw new ApiError(400, 'INVALID_REQUEST')
          }
          const change = differences(current, sent)
          // A value that is already the right one is no change, such as when an answer was lost.
          if (change) requireSeen(current, request.body)
          const next = { ...current, ...change?.after }
          if (change) {
            await tx
              .update(expenseRule)
              .set({ amount: next.amount, days: next.days, level: next.level })
              .where(and(eq(expenseRule.companyId, companyId), eq(expenseRule.id, row.id)))
            await followRule(tx, companyId, row, 'changed')
            if (blocks(current) || blocks(next)) await tellApprovalRulesChanged(tx, deps, member)
            await recordSettingChange(tx, deps, { companyId, actorId, area: 'rule', targetId: row.id, ...change })
          }
          return { id: row.id, currency: company.currency, ...next }
        },
      )
    },
  )

  app.delete<IdParams & { Querystring: Seen }>(
    '/api/rules/:id',
    {
      config: { access: 'settings.manage', personLimit: SETTINGS },
      schema: {
        summary: 'Removes a rule, if it is still the expected one',
        params: idParams,
        querystring: closed(seen),
        response: {
          204: noContent,
          403: refusal('FORBIDDEN'),
          404: refusal('NOT_FOUND'),
          409: refusal('CHANGED_MEANWHILE'),
        },
      },
    },
    async (request, reply) => {
      const member = memberOf(request)
      const { companyId, userId: actorId } = member
      await changeSettings(
        deps,
        member,
        (may) => may('settings.manage'),
        async (tx) => {
          const row = await rowOf(tx, companyId, request.params.id)
          if (!row) throw notFound()
          const before = stateOf(row)
          requireSeen(before, request.query)
          await tx.delete(expenseRule).where(and(eq(expenseRule.companyId, companyId), eq(expenseRule.id, row.id)))
          const gone = await followRule(tx, companyId, row, 'removed')
          if (blocks(before)) await tellApprovalRulesChanged(tx, deps, member)
          await recordSettingChange(tx, deps, {
            companyId,
            actorId,
            area: 'rule',
            targetId: row.id,
            before: { ...before, ...gone },
            after: null,
          })
        },
      )
      return reply.code(204).send()
    },
  )
}

function requireSeen(rule: State, { expectedAmount, expectedDays, expectedLevel }: Seen): void {
  const expected = { amount: expectedAmount, days: expectedDays, level: expectedLevel }
  if (differences(rule, expected) !== null) throw new ApiError(409, 'CHANGED_MEANWHILE')
}

const blocks = (rule: State) => rule.level === 'block'

function stateOf({ kind, categoryId, amount, days, level }: typeof expenseRule.$inferSelect): State {
  return { kind, categoryId, amount, days, level }
}

async function rowOf(tx: Tx, companyId: string, id: string) {
  const [row] = await tx
    .select()
    .from(expenseRule)
    .where(and(eq(expenseRule.companyId, companyId), eq(expenseRule.id, id)))
  return row
}

/** A limit is for a category that people can choose. */
async function requireCategory(tx: Tx, companyId: string, id: string): Promise<void> {
  const found = await tx
    .select({ id: category.id })
    .from(category)
    .where(and(eq(category.companyId, companyId), eq(category.id, id), isNull(category.archivedAt)))
  if (found.length === 0) throw new ApiError(422, 'UNKNOWN_CATEGORY')
}
