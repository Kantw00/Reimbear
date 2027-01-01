import type { FastifyInstance } from 'fastify'
import { decodeCursor } from '../business/cursor.ts'
import { memberOf } from '../business/ids.ts'
import { report, ruleFinding } from '../db/expense-schema.ts'
import type { Deps } from '../deps.ts'
import { refusal } from '../errors.ts'
import { uuid } from '../id-schema.ts'
import { noteOf } from '../mileage/texts.ts'
import { answer, closed, flag, type IdParams, idParams, level, listOf, nullable, text } from '../settings/schemas.ts'
import { listWaiting } from './queue.ts'
import { approveTogether, BULK_REFUSALS, type Decision, decide, type Seen } from './service.ts'

const version = { type: 'integer', minimum: 1 }
const number = { type: 'integer' }
const approvalLevel = { type: 'integer', enum: [1, 2] }
const named = answer({ userId: text, name: text })

const waiting = answer({
  id: text,
  number,
  title: text,
  single: flag,
  version: number,
  owner: named,
  submittedAt: { type: 'string', format: 'date-time' },
  total: number,
  currency: text,
  totals: { ...listOf(answer({ currency: text, amount: number })), description: 'What was paid in each currency' },
  count: number,
  findings: listOf(answer({ kind: { type: 'string', enum: ruleFinding.kind.enumValues }, level, count: number })),
  flagged: flag,
  notChecked: {
    ...flag,
    description:
      'Whether a limit of the policy was not checked, because something was missing. It is no finding, and the report is ' +
      'not approved with others all the same',
  },
  actingFor: nullable(named),
  level: approvalLevel,
})
const decided = answer({
  id: text,
  state: { type: 'string', enum: report.state.enumValues },
  level: approvalLevel,
  version: number,
})

const config = { access: 'report.approve' } as const

/** Adds the routes of approvals. */
export async function approvalRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  app.get<{ Querystring: { before?: string; limit: number } }>(
    '/api/approvals',
    {
      config,
      schema: {
        summary: 'Lists the reports that wait for a decision of the caller, from the latest',
        querystring: closed({
          before: text,
          limit: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
        }),
        response: { 200: answer({ reports: listOf(waiting), next: nullable(text) }) },
      },
    },
    async (request) => {
      const { before, limit } = request.query
      const start = before === undefined ? undefined : decodeCursor(before)
      return listWaiting(deps, memberOf(request), { before: start, limit })
    },
  )

  app.post<{ Body: { reports: Seen[] } }>(
    '/api/approvals/approve',
    {
      config,
      schema: {
        summary: 'Approves several reports, each on its own, and says for each why it was not',
        body: closed(
          {
            reports: {
              ...listOf(closed({ id: uuid, version }, ['id', 'version'])),
              minItems: 1,
              maxItems: 50,
            },
          },
          ['reports'],
        ),
        response: {
          200: answer({
            results: listOf(answer({ id: text, code: { ...nullable(text), enum: [...BULK_REFUSALS, null] } })),
          }),
        },
      },
    },
    async (request) => ({ results: await approveTogether(deps, memberOf(request), request.body.reports) }),
  )

  decisionRoute(app, deps, 'approve', 'Approves a report')
  decisionRoute(app, deps, 'refuse', 'Refuses a report and gives it back to its owner, with a reason')
  decisionRoute(app, deps, 'ask-correction', 'Gives a report back to its owner to correct it, with a reason')
}

function decisionRoute(app: FastifyInstance, deps: Deps, action: Decision, summary: string): void {
  app.post<IdParams & { Body: { version: number; reason?: string } }>(
    `/api/approvals/:id/${action}`,
    {
      config,
      schema: {
        summary,
        params: idParams,
        body: closed({ version, reason: { type: 'string', maxLength: 1000 } }, ['version']),
        response: {
          200: decided,
          403: refusal('FORBIDDEN'),
          404: refusal('NOT_FOUND'),
          409: refusal('ALREADY_DECIDED', 'CHANGED_MEANWHILE'),
          ...(action === 'approve' ? {} : { 422: refusal('REASON_REQUIRED') }),
        },
      },
    },
    async (request) => {
      const { version, reason } = request.body
      // An empty reason is none, and whether one is needed depends on the decision.
      const note = reason === undefined || reason.trim() === '' ? undefined : noteOf(reason)
      return decide(deps, memberOf(request), { id: request.params.id, version }, action, note)
    },
  )
}
