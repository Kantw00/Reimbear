import { and, count, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { cursorTime, decodeCursor, encodeCursor } from '../business/cursor.ts'
import { memberOf } from '../business/ids.ts'
import { notice, noticePreference } from '../db/expense-schema.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { ApiError, refusal } from '../errors.ts'
import { uuid as id } from '../id-schema.ts'
import { isEmailed, NOTICE_KIND_NAMES, NOTICE_KINDS, type NoticeKind } from './kinds.ts'
import { titlesOf } from './titles.ts'

const kind = { type: 'string', enum: NOTICE_KIND_NAMES }
const moment = { type: 'string', format: 'date-time' }
const nullable = (schema: { type: string }) => ({ ...schema, type: [schema.type, 'null'] })
const closed = (properties: Record<string, object>) => ({
  type: 'object',
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
})

const NOTICE = closed({
  id,
  kind,
  reportId: nullable(id),
  title: {
    ...nullable({ type: 'string' }),
    description:
      'Of the report, or the merchant or the trip of an expense that was sent on its own: `data` has `single`',
  },
  data: { type: 'object', additionalProperties: { type: 'string' } },
  createdAt: moment,
  readAt: nullable(moment),
})
const PREFERENCE = closed({ kind, email: { type: 'boolean' }, always: { type: 'boolean' } })

/** The most notices in a page, and the most ids that one request marks as read. */
const PAGE_MAX = 100

/** Adds the routes of the notices of a person, and which of them also come as emails. */
export async function noticeRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  app.get<{ Querystring: { before?: string; limit: number } }>(
    '/api/notices',
    {
      config: { access: 'member' },
      schema: {
        summary: 'Lists the notices of the person, from the latest, and counts those not read yet',
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            before: { type: 'string' },
            limit: { type: 'integer', minimum: 1, maximum: PAGE_MAX, default: 50 },
          },
        },
        response: {
          200: {
            description: 'A page of notices',
            ...closed({
              notices: { type: 'array', items: NOTICE },
              unread: { type: 'integer' },
              next: { type: ['string', 'null'] },
            }),
          },
          400: refusal('INVALID_REQUEST'),
        },
      },
    },
    async (request) => {
      const { userId, companyId } = memberOf(request)
      const { before, limit } = request.query
      const after = before === undefined ? undefined : decodeCursor(before)
      const own = and(eq(notice.companyId, companyId), eq(notice.userId, userId))
      return withCompany(deps.db, companyId, async (tx) => {
        const rows = await tx
          .select({
            id: notice.id,
            kind: notice.kind,
            reportId: notice.reportId,
            data: notice.data,
            createdAt: notice.createdAt,
            readAt: notice.readAt,
            at: cursorTime(notice.createdAt),
          })
          .from(notice)
          .where(
            and(own, after && sql`(${notice.createdAt}, ${notice.id}) < (${after.at}::timestamptz, ${after.id}::uuid)`),
          )
          .orderBy(sql`${notice.createdAt} desc, ${notice.id} desc`)
          // One more than the page tells whether another page follows.
          .limit(limit + 1)
        const [unread] = await tx
          .select({ count: count() })
          .from(notice)
          .where(and(own, isNull(notice.readAt)))
        const page = rows.slice(0, limit)
        const last = page.at(-1)
        const titles = await titlesOf(tx, { companyId, userId }, page)
        return {
          notices: page.map(({ at: _, ...row }) => ({ ...row, title: titles.get(row.id) ?? null })),
          unread: unread?.count ?? 0,
          next: rows.length > limit && last ? encodeCursor(last) : null,
        }
      })
    },
  )

  app.post<{ Body: { ids: string[] } | { all: true } }>(
    '/api/notices/read',
    {
      config: { access: 'member' },
      schema: {
        summary: 'Marks notices of the person as read. An id that is not one of theirs is passed over',
        body: {
          oneOf: [
            closed({ ids: { type: 'array', items: id, minItems: 1, maxItems: PAGE_MAX } }),
            closed({ all: { type: 'boolean', const: true } }),
          ],
        },
        response: {
          204: { description: 'The notices are read', type: 'null' },
          400: refusal('INVALID_REQUEST'),
        },
      },
    },
    async (request, reply) => {
      const { userId, companyId } = memberOf(request)
      const { body } = request
      await withCompany(deps.db, companyId, (tx) =>
        tx
          .update(notice)
          .set({ readAt: sql`now()` })
          .where(
            and(
              eq(notice.companyId, companyId),
              eq(notice.userId, userId),
              isNull(notice.readAt),
              'ids' in body ? inArray(notice.id, body.ids) : undefined,
            ),
          ),
      )
      return reply.code(204).send()
    },
  )

  app.get(
    '/api/notice-preferences',
    {
      config: { access: 'member' },
      schema: {
        summary: 'Tells which notices also come to the person as emails',
        response: {
          200: {
            description: 'Every kind of notice. One that is always sent cannot be switched off',
            ...closed({ preferences: { type: 'array', items: PREFERENCE } }),
          },
        },
      },
    },
    async (request) => {
      const { userId, companyId } = memberOf(request)
      const chosen = await withCompany(deps.db, companyId, (tx) =>
        tx
          .select({ kind: noticePreference.kind, email: noticePreference.email })
          .from(noticePreference)
          .where(and(eq(noticePreference.companyId, companyId), eq(noticePreference.userId, userId))),
      )
      const choices = new Map(chosen.map((row) => [row.kind, row.email]))
      return { preferences: NOTICE_KIND_NAMES.map((name) => preference(name, choices.get(name))) }
    },
  )

  app.patch<{ Body: { kind: NoticeKind; email: boolean } }>(
    '/api/notice-preferences',
    {
      config: { access: 'member' },
      schema: {
        summary: 'Chooses whether one kind of notice also comes to the person as an email',
        body: closed({ kind, email: { type: 'boolean' } }),
        response: {
          200: { description: 'What the person chose', ...PREFERENCE },
          400: refusal('INVALID_REQUEST'),
          422: refusal('NOTICE_NOT_OPTIONAL'),
        },
      },
    },
    async (request) => {
      const { userId, companyId } = memberOf(request)
      const { kind, email } = request.body
      if (NOTICE_KINDS[kind].email === 'always') throw new ApiError(422, 'NOTICE_NOT_OPTIONAL')
      await withCompany(deps.db, companyId, (tx) =>
        tx
          .insert(noticePreference)
          .values({ companyId, userId, kind, email })
          .onConflictDoUpdate({
            target: [noticePreference.companyId, noticePreference.userId, noticePreference.kind],
            set: { email },
          }),
      )
      return preference(kind, email)
    },
  )
}

function preference(kind: NoticeKind, choice: boolean | undefined) {
  return { kind, email: isEmailed(kind, choice), always: NOTICE_KINDS[kind].email === 'always' }
}
