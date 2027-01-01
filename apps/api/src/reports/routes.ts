import type { ReportState } from '@reimbear/core'
import type { FastifyInstance } from 'fastify'
import { NEW_REPORTS } from '../auth/person-limits.ts'
import { memberOf } from '../business/ids.ts'
import type { Deps } from '../deps.ts'
import { refusal } from '../errors.ts'
import { shownDistance } from '../mileage/distance.ts'
import { measuredOf } from '../mileage/measured.ts'
import { type IdParams, idParams, noContent } from '../settings/schemas.ts'
import { addComment } from './comments.ts'
import {
  changeReport,
  createReport,
  deleteReport,
  type NewReport,
  type ReportChanges,
  withdrawReport,
} from './drafts.ts'
import { listReports, readReport, type ShownReport } from './read.ts'
import * as schemas from './schemas.ts'
import { singleRoute } from './single.ts'
import { type Explanation, submitReport } from './submit.ts'

const NOT_FOUND = refusal('NOT_FOUND')
const config = { access: 'expense.create' } as const
/** Who may read a report depends on the report. */
const READERS = { access: 'member' } as const

/** Adds the routes of reports, up to their submission, and the one that sends expenses on their own. */
export async function reportRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  app.get<{ Querystring: { state?: ReportState; details?: boolean; before?: string; limit: number } }>(
    '/api/reports',
    {
      config,
      schema: {
        summary: 'Lists the reports of the person, from the newest, and what the company owes them',
        querystring: schemas.listQuery,
        response: { 200: schemas.reports },
      },
    },
    async (request) => listReports(deps, memberOf(request), request.query),
  )

  app.post<{ Body: NewReport }>(
    '/api/reports',
    {
      config: { ...config, personLimit: NEW_REPORTS },
      schema: {
        summary: 'Creates a report of expenses that are in no other, or of none yet',
        body: schemas.newReport,
        response: {
          200: schemas.createdReport,
          201: schemas.createdReport,
          409: refusal('ID_ALREADY_USED', 'EXPENSE_IN_REPORT'),
          422: refusal('UNKNOWN_EXPENSE', 'REPORT_FULL'),
        },
      },
    },
    async (request, reply) => {
      const { created, report } = await createReport(deps, memberOf(request), request.body)
      return reply.code(created === 'created' ? 201 : 200).send(report)
    },
  )

  app.get<IdParams>(
    '/api/reports/:id',
    {
      config: READERS,
      schema: {
        summary: 'Reads a report with all that it holds, and what the caller can do with it',
        params: idParams,
        response: { 200: schemas.wholeReport, 404: NOT_FOUND },
      },
    },
    async (request) => answerOf(await readReport(deps, memberOf(request), request.params.id)),
  )

  app.patch<IdParams & { Body: ReportChanges }>(
    '/api/reports/:id',
    {
      config,
      schema: {
        summary: 'Renames a draft, and moves expenses into it and out of it',
        params: idParams,
        body: schemas.reportChanges,
        response: {
          200: schemas.changedReport,
          404: NOT_FOUND,
          409: refusal('REPORT_NOT_DRAFT', 'REPORT_IS_SINGLE', 'CHANGED_MEANWHILE', 'EXPENSE_IN_REPORT'),
          422: refusal('UNKNOWN_EXPENSE', 'REPORT_FULL'),
        },
      },
    },
    async (request) => changeReport(deps, memberOf(request), request.params.id, request.body),
  )

  app.delete<IdParams>(
    '/api/reports/:id',
    {
      config,
      schema: {
        summary: 'Deletes a draft that was never submitted. Its expenses are kept',
        params: idParams,
        response: {
          204: noContent,
          404: NOT_FOUND,
          409: refusal('REPORT_NOT_DRAFT', 'REPORT_WAS_SUBMITTED', 'REPORT_IS_SINGLE'),
        },
      },
    },
    async (request, reply) => {
      await deleteReport(deps, memberOf(request), request.params.id)
      return reply.code(204).send()
    },
  )

  app.post<IdParams & { Body: { version: number; explanations: Explanation[] } }>(
    '/api/reports/:id/submit',
    {
      config,
      schema: {
        summary: 'Sends a report to whoever approves it, and says which amounts were fixed otherwise than shown',
        params: idParams,
        body: schemas.submission,
        response: {
          200: schemas.sent,
          404: NOT_FOUND,
          409: refusal('REPORT_NOT_DRAFT', 'CHANGED_MEANWHILE'),
          422: schemas.submissionRefused,
          429: schemas.rateLimited,
        },
      },
    },
    async (request) => submitReport(deps, memberOf(request), request.params.id, request.body),
  )

  app.post<IdParams & { Body: { version: number } }>(
    '/api/reports/:id/withdraw',
    {
      config,
      schema: {
        summary: 'Takes a report back while nobody has decided on it',
        params: idParams,
        body: schemas.withdrawal,
        response: {
          200: schemas.changedReport,
          404: NOT_FOUND,
          409: refusal('ALREADY_DECIDED', 'CHANGED_MEANWHILE'),
          429: schemas.rateLimited,
        },
      },
    },
    async (request) => withdrawReport(deps, memberOf(request), request.params.id, request.body.version),
  )

  app.post<IdParams & { Body: { id?: string; body: string; expenseId?: string } }>(
    '/api/reports/:id/comments',
    {
      config: READERS,
      schema: {
        summary: 'Comments on a report that the caller may read, or on one of its expenses',
        params: idParams,
        body: schemas.newComment,
        response: {
          200: { ...schemas.addedComment, description: 'The same comment was sent before' },
          201: { ...schemas.addedComment, description: 'The comment is written' },
          404: NOT_FOUND,
          409: refusal('COMMENTS_CLOSED', 'COMMENTS_FULL', 'ID_ALREADY_USED'),
          422: refusal('UNKNOWN_EXPENSE'),
          429: schemas.rateLimited,
        },
      },
    },
    async (request, reply) => {
      const { created, comment } = await addComment(deps, memberOf(request), request.params.id, request.body)
      return reply.code(created === 'created' ? 201 : 200).send(comment)
    },
  )

  await singleRoute(app, deps)
}

/** The schema of the answer leaves out the columns that it does not name. */
function answerOf({ row, expenses, ...shown }: ShownReport) {
  return {
    ...row,
    ...shown,
    expenses: expenses.map(({ row, trip, ...rest }) => ({
      ...row,
      ...rest,
      wasSent: row.lockedAt !== null,
      trip: trip && {
        vehicleId: trip.vehicleId,
        from: trip.fromPlace,
        to: trip.toPlace,
        ...shownDistance(trip),
        measured: measuredOf(trip),
      },
    })),
  }
}
