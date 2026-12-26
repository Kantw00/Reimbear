import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { unionAll } from 'drizzle-orm/pg-core'
import type { FastifyInstance } from 'fastify'
import { cursorTime, decodeCursor, encodeCursor } from '../business/cursor.ts'
import { memberOf } from '../business/ids.ts'
import type { Tx } from '../db/client.ts'
import { memberView, settingChange } from '../db/expense-schema.ts'
import { auditEvent } from '../db/schema.ts'
import type { SettingArea } from '../db/setting-changes.ts'
import { withCompany } from '../db/with-company.ts'
import type { Deps } from '../deps.ts'
import { answer, closed, listOf, nullable, text } from './schemas.ts'

const AREAS: readonly SettingArea[] = settingChange.area.enumValues

export function historyRoutes(app: FastifyInstance, deps: Deps): void {
  app.get<{ Querystring: { area?: SettingArea; before?: string; limit: number } }>(
    '/api/setting-changes',
    {
      config: { access: 'audit.read' },
      schema: {
        summary:
          'Lists who changed which setting, when, from what and to what, from the latest change. A person who joined ' +
          'the company in a team is among the changes of the teams',
        querystring: closed({
          area: { type: 'string', enum: AREAS },
          before: text,
          limit: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
        }),
        response: {
          200: answer({
            changes: listOf(
              answer({
                id: text,
                actor: answer({ userId: text, name: text }),
                at: text,
                area: { type: 'string', enum: AREAS },
                targetId: nullable(text),
                // The values of the setting, whatever they are. Null: it did not exist, or it is gone.
                before: {},
                after: {},
              }),
            ),
            next: nullable(text),
          }),
        },
      },
    },
    async (request) => {
      const { companyId } = memberOf(request)
      const { area, before, limit } = request.query
      const start = before === undefined ? undefined : decodeCursor(before)
      const rows = await withCompany(deps.db, companyId, (tx) => {
        const changes = changesOf(tx, companyId, area)
        return (
          tx
            .select({
              id: changes.id,
              actor: { userId: changes.actorId, name: memberView.name },
              at: changes.at,
              area: changes.area,
              targetId: changes.targetId,
              before: changes.before,
              after: changes.after,
              position: cursorTime(changes.at),
            })
            .from(changes)
            .innerJoin(memberView, and(eq(memberView.companyId, companyId), eq(memberView.userId, changes.actorId)))
            .where(start && sql`(${changes.at}, ${changes.id}) < (${start.at}::timestamptz, ${start.id}::uuid)`)
            .orderBy(desc(changes.at), desc(changes.id))
            // One more than the page tells whether another page follows.
            .limit(limit + 1)
        )
      })
      const page = rows.slice(0, limit)
      const last = page.at(-1)
      return {
        changes: page.map(({ position: _, ...change }) => ({ ...change, at: change.at.toISOString() })),
        next: last && rows.length > limit ? encodeCursor({ at: last.position, id: last.id }) : null,
      }
    },
  )
}

/**
 * The changes of one area, or of all. Whoever enters a team as they join the company does so with the identity role,
 * which keeps no change of a setting: that is read from the activity log, in the form of the other moves.
 */
function changesOf(tx: Tx, companyId: string, area: SettingArea | undefined) {
  const { id, actorId, at, targetId, before, after } = settingChange
  const kept = tx
    .select({ id, actorId, at, area: settingChange.area, targetId, before, after })
    .from(settingChange)
    .where(and(eq(settingChange.companyId, companyId), area === undefined ? undefined : eq(settingChange.area, area)))
  if (area !== undefined && area !== 'team') return kept.as('changes')
  const teamId = sql`${auditEvent.data} ->> 'teamId'`
  const inTeam = (team: ReturnType<typeof sql>) =>
    sql`jsonb_build_object('people', jsonb_build_array(jsonb_build_object('userId', ${auditEvent.actorId}, 'teamId', ${team})))`
  const entries = tx
    .select({
      // An event has a number. This id is the same each time, as the place in the list needs.
      id: sql<string>`md5(${auditEvent.companyId}::text || ':' || ${auditEvent.seq})::uuid`,
      actorId: sql<string>`${auditEvent.actorId}`,
      at: auditEvent.occurredAt,
      area: sql<SettingArea>`'team'`,
      targetId: sql<string>`(${teamId})::uuid`,
      before: sql<unknown>`${inTeam(sql`null`)}`,
      after: sql<unknown>`${inTeam(teamId)}`,
    })
    .from(auditEvent)
    .where(
      and(
        eq(auditEvent.companyId, companyId),
        inArray(auditEvent.action, ['invitation.accepted', 'member.provisioned']),
        sql`${teamId} is not null`,
      ),
    )
  return unionAll(kept, entries).as('changes')
}
