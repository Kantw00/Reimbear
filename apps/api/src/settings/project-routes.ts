import { and, asc, eq, isNull, ne, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { SETTINGS } from '../auth/person-limits.ts'
import { memberOf, notFound } from '../business/ids.ts'
import { requirePlace } from '../business/limits.ts'
import type { Tx } from '../db/client.ts'
import { project } from '../db/expense-schema.ts'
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
  text,
} from './schemas.ts'

/** Archived ones included, as in what the list of the projects gives. */
const MOST_PROJECTS = 5_000
const NAME_LENGTH = 100
const CODE_LENGTH = 30

const projectAnswer = answer({ id: text, name: text, code: nullable(text), archived: flag })

export function projectRoutes(app: FastifyInstance, deps: Deps): void {
  app.get(
    '/api/projects',
    {
      config: { access: 'member' },
      schema: {
        summary: 'Lists the projects by name, archived ones included',
        response: { 200: answer({ projects: listOf(projectAnswer) }) },
      },
    },
    async (request) => {
      const { companyId } = memberOf(request)
      const rows = await withCompany(deps.db, companyId, (tx) =>
        tx
          .select()
          .from(project)
          .where(eq(project.companyId, companyId))
          .orderBy(asc(sql`lower(${project.name})`), asc(project.id)),
      )
      return { projects: rows.map((row) => ({ id: row.id, ...stateOf(row) })) }
    },
  )

  app.post<{ Body: { id: string; name: string; code?: string | null } }>(
    '/api/projects',
    {
      config: { access: 'settings.manage', personLimit: SETTINGS },
      schema: {
        summary: 'Adds a project',
        body: closed({ id: uuid, name: text, code: nullable(text) }, ['id', 'name']),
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
      const name = lineOf(request.body.name, NAME_LENGTH)
      const code = optionalLine(request.body.code, CODE_LENGTH) ?? null
      const isNew = await changeSettings(
        deps,
        member,
        (may) => may('settings.manage'),
        async (tx) => {
          const isThere = (await rowOf(tx, companyId, id)) !== undefined
          if (await wasMadeBy(tx, member, { area: 'project', id, isThere })) return false
          await requirePlace(tx, project, eq(project.companyId, companyId), { of: companyId, most: MOST_PROJECTS })
          await requireFreeName(tx, companyId, name, id)
          await tx.insert(project).values({ id, companyId, name, code })
          const after = { name, code }
          await recordSettingChange(tx, deps, {
            companyId,
            actorId,
            area: 'project',
            targetId: id,
            before: null,
            after,
          })
          return true
        },
      )
      return reply.code(isNew ? 201 : 200).send({ id })
    },
  )

  app.patch<IdParams & { Body: { name?: string; code?: string | null; archived?: boolean } }>(
    '/api/projects/:id',
    {
      config: { access: 'settings.manage', personLimit: SETTINGS },
      schema: {
        summary: 'Renames a project, changes its code, or archives it',
        params: idParams,
        body: { ...closed({ name: text, code: nullable(text), archived: flag }), minProperties: 1 },
        response: {
          200: projectAnswer,
          403: refusal('FORBIDDEN'),
          404: refusal('NOT_FOUND'),
          409: refusal('NAME_TAKEN'),
        },
      },
    },
    async (request) => {
      const member = memberOf(request)
      const { companyId, userId: actorId } = member
      const sent = {
        name: optionalLine(request.body.name, NAME_LENGTH),
        code: optionalLine(request.body.code, CODE_LENGTH),
        archived: request.body.archived,
      }
      return changeSettings(
        deps,
        member,
        (may) => may('settings.manage'),
        async (tx) => {
          const row = await rowOf(tx, companyId, request.params.id)
          if (!row) throw notFound()
          const current = stateOf(row)
          const change = differences(current, sent)
          if (!change) return { id: row.id, ...current }
          const next = { ...current, ...change.after }
          if (!next.archived) await requireFreeName(tx, companyId, next.name, row.id)
          const { archived, ...fields } = change.after
          await tx
            .update(project)
            .set({ ...fields, ...(archived !== undefined && { archivedAt: archived ? new Date() : null }) })
            .where(and(eq(project.companyId, companyId), eq(project.id, row.id)))
          await recordSettingChange(tx, deps, { companyId, actorId, area: 'project', targetId: row.id, ...change })
          return { id: row.id, ...next }
        },
      )
    },
  )
}

function stateOf({ name, code, archivedAt }: typeof project.$inferSelect) {
  return { name, code, archived: archivedAt !== null }
}

async function rowOf(tx: Tx, companyId: string, id: string) {
  const [row] = await tx
    .select()
    .from(project)
    .where(and(eq(project.companyId, companyId), eq(project.id, id)))
  return row
}

/** Compares as the unique index of the database does. */
async function requireFreeName(tx: Tx, companyId: string, name: string, exceptId: string): Promise<void> {
  const taken = await tx
    .select({ id: project.id })
    .from(project)
    .where(
      and(
        eq(project.companyId, companyId),
        eq(sql`lower(${project.name})`, sql`lower(${name})`),
        isNull(project.archivedAt),
        ne(project.id, exceptId),
      ),
    )
  if (taken.length > 0) throw new ApiError(409, 'NAME_TAKEN')
}
