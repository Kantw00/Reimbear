import { EXPENSE_KINDS, type ExpenseKind } from '@reimbear/reading'
import { and, asc, eq, isNull, max, ne, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { SETTINGS } from '../auth/person-limits.ts'
import { memberOf, notFound } from '../business/ids.ts'
import { requirePlace } from '../business/limits.ts'
import type { Tx } from '../db/client.ts'
import { category } from '../db/expense-schema.ts'
import { recordSettingChange } from '../db/setting-changes.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError, refusal } from '../errors.ts'
import { uuid } from '../id-schema.ts'
import { changeSettings, differences, wasMadeBy } from './change.ts'
import {
  answer,
  closed,
  flag,
  type IdParams,
  idParams,
  lineOf,
  listOf,
  nullable,
  optionalLine,
  seesAccounts,
  text,
} from './schemas.ts'
import { accountingOf } from './service.ts'
import { recoveryIn } from './starter.ts'

/** Archived ones included. */
const MOST_CATEGORIES = 500
const NAME_LENGTH = 100
const ACCOUNT_LENGTH = 50

type Accounts = {
  account: string | null
  accountName: string | null
  vatAccount: string | null
  vatAccountName: string | null
  vatRecoveryPercent: number
}
type Fields = Accounts & { name: string; kind: ExpenseKind | null; needsAttendees: boolean; position: number }
type Body = Partial<Fields>
type State = Fields & { archived: boolean }

/**
 * What an accountant can change: the accounts and the VAT. All else is the administrator's, who can change these too.
 * The kind is part of that: it decides which category a reading proposes to the whole company.
 */
const ACCOUNTANT_FIELDS: ReadonlySet<string> = new Set([
  'account',
  'accountName',
  'vatAccount',
  'vatAccountName',
  'vatRecoveryPercent',
] satisfies (keyof Fields)[])

const accountsSchema = {
  account: nullable(text),
  accountName: nullable(text),
  vatAccount: nullable(text),
  vatAccountName: nullable(text),
  vatRecoveryPercent: { type: 'integer', minimum: 0, maximum: 100 },
}
const kindSchema = nullable({ type: 'string', enum: [...EXPENSE_KINDS, null] })
const fieldsSchema = {
  name: text,
  kind: kindSchema,
  needsAttendees: flag,
  position: { type: 'integer', minimum: 0, maximum: 1_000_000 },
  ...accountsSchema,
}
const categoryAnswer = answer(
  {
    id: text,
    name: text,
    kind: kindSchema,
    needsAttendees: flag,
    position: { type: 'integer' },
    archived: flag,
  },
  accountsSchema,
)

export function categoryRoutes(app: FastifyInstance, deps: Deps): void {
  app.get(
    '/api/categories',
    {
      config: { access: 'member' },
      schema: {
        summary: 'Lists the categories, archived ones included, with their accounts for whoever may see them',
        response: { 200: answer({ categories: listOf(categoryAnswer) }) },
      },
    },
    async (request) => {
      const member = memberOf(request)
      const rows = await withCompany(deps.db, member.companyId, async (tx) => {
        await accountingOf(tx, deps, member.companyId)
        return tx
          .select()
          .from(category)
          .where(eq(category.companyId, member.companyId))
          .orderBy(asc(category.position), asc(category.createdAt), asc(category.id))
      })
      return { categories: rows.map((row) => shown(row.id, stateOf(row), seesAccounts(member))) }
    },
  )

  app.post<{ Body: Body & { id: string; name: string } }>(
    '/api/categories',
    {
      config: { access: 'settings.manage', personLimit: SETTINGS },
      schema: {
        summary: 'Adds a category',
        body: closed({ id: uuid, ...fieldsSchema }, ['id', 'name']),
        response: {
          200: answer({ id: text }),
          201: answer({ id: text }),
          403: refusal('FORBIDDEN'),
          409: refusal('LIMIT_REACHED', 'ID_ALREADY_USED', 'NAME_TAKEN'),
        },
      },
    },
    async (request, reply) => {
      const member = memberOf(request)
      const { companyId, userId: actorId } = member
      const id = request.body.id.toLowerCase()
      const sent = readFields(request.body)
      const isNew = await changeSettings(
        deps,
        member,
        (may) => may('settings.manage'),
        async (tx, { company }) => {
          const isThere = (await rowOf(tx, companyId, id)) !== undefined
          if (await wasMadeBy(tx, member, { area: 'category', id, isThere })) return false
          const name = lineOf(request.body.name, NAME_LENGTH)
          await requirePlace(tx, category, eq(category.companyId, companyId), { of: companyId, most: MOST_CATEGORIES })
          await requireFreeName(tx, companyId, name, id)
          const fields: Fields = {
            name,
            kind: sent.kind ?? null,
            needsAttendees: sent.needsAttendees ?? false,
            position: sent.position ?? (await nextPosition(tx, companyId)),
            account: sent.account ?? null,
            accountName: sent.accountName ?? null,
            vatAccount: sent.vatAccount ?? null,
            vatAccountName: sent.vatAccountName ?? null,
            vatRecoveryPercent: sent.vatRecoveryPercent ?? recoveryIn(company.country),
          }
          await tx.insert(category).values({ id, companyId, ...fields })
          const change = { companyId, actorId, area: 'category', targetId: id, before: null, after: fields } as const
          await recordSettingChange(tx, deps, change)
          return true
        },
      )
      return reply.code(isNew ? 201 : 200).send({ id })
    },
  )

  app.patch<IdParams & { Body: Body & { archived?: boolean } }>(
    '/api/categories/:id',
    {
      config: { access: 'member', personLimit: SETTINGS },
      schema: {
        summary: 'Changes a category, as an administrator, or its accounts and VAT, as an accountant',
        params: idParams,
        body: { ...closed({ ...fieldsSchema, archived: flag }), minProperties: 1 },
        response: {
          200: categoryAnswer,
          403: refusal('FORBIDDEN'),
          404: refusal('NOT_FOUND'),
          409: refusal('NAME_TAKEN'),
        },
      },
    },
    async (request) => {
      const member = memberOf(request)
      const { companyId, userId: actorId } = member
      const { id } = request.params
      const sent = { ...readFields(request.body), archived: request.body.archived }
      const isForAccountant = Object.keys(request.body).every((field) => ACCOUNTANT_FIELDS.has(field))
      return changeSettings(
        deps,
        member,
        (may) => may('settings.manage') || (isForAccountant && may('report.review')),
        async (tx) => {
          const row = await rowOf(tx, companyId, id)
          if (!row) throw notFound()
          const current = stateOf(row)
          const change = differences(current, sent)
          if (!change) return shown(row.id, current, true)
          const next: State = { ...current, ...change.after }
          if (!next.archived) await requireFreeName(tx, companyId, next.name, row.id)
          const { archived, ...fields } = change.after
          await tx
            .update(category)
            .set({ ...fields, ...(archived !== undefined && { archivedAt: archived ? new Date() : null }) })
            .where(and(eq(category.companyId, companyId), eq(category.id, row.id)))
          await recordSettingChange(tx, deps, { companyId, actorId, area: 'category', targetId: row.id, ...change })
          return shown(row.id, next, true)
        },
      )
    },
  )
}

/** Reads the fields of a request that matched its schema. One that was not sent stays undefined. */
function readFields(body: Body): { [K in keyof Fields]?: Fields[K] | undefined } {
  return {
    name: optionalLine(body.name, NAME_LENGTH),
    kind: body.kind,
    needsAttendees: body.needsAttendees,
    position: body.position,
    account: optionalLine(body.account, ACCOUNT_LENGTH),
    accountName: optionalLine(body.accountName, NAME_LENGTH),
    vatAccount: optionalLine(body.vatAccount, ACCOUNT_LENGTH),
    vatAccountName: optionalLine(body.vatAccountName, NAME_LENGTH),
    vatRecoveryPercent: body.vatRecoveryPercent,
  }
}

function stateOf(row: typeof category.$inferSelect): State {
  const { name, kind, needsAttendees, position, account, accountName, vatAccount, vatAccountName } = row
  const { vatRecoveryPercent, archivedAt } = row
  const accounts = { account, accountName, vatAccount, vatAccountName, vatRecoveryPercent }
  return { name, kind, needsAttendees, position, ...accounts, archived: archivedAt !== null }
}

function shown(id: string, state: State, withAccounts: boolean) {
  const { name, kind, needsAttendees, position, archived, ...accounts } = state
  return { id, name, kind, needsAttendees, position, archived, ...(withAccounts && accounts) }
}

async function rowOf(tx: Tx, companyId: string, id: string) {
  const [row] = await tx
    .select()
    .from(category)
    .where(and(eq(category.companyId, companyId), eq(category.id, id)))
  return row
}

/** Compares as the unique index of the database does. */
async function requireFreeName(tx: Tx, companyId: string, name: string, exceptId: string): Promise<void> {
  const taken = await tx
    .select({ id: category.id })
    .from(category)
    .where(
      and(
        eq(category.companyId, companyId),
        eq(sql`lower(${category.name})`, sql`lower(${name})`),
        isNull(category.archivedAt),
        ne(category.id, exceptId),
      ),
    )
  if (taken.length > 0) throw new ApiError(409, 'NAME_TAKEN')
}

async function nextPosition(tx: Tx, companyId: string): Promise<number> {
  const [last] = await tx
    .select({ position: max(category.position) })
    .from(category)
    .where(eq(category.companyId, companyId))
  return (last?.position ?? 0) + 1
}
