import type { Client } from 'openapi-fetch'
import { api } from '../../../api/client.ts'

export type Comment = {
  id: string
  by: { userId: string; name: string }
  body: string
  expenseId: string | null
  createdAt: string
}

/** The two routes of a report that this page needs, as they answer: they are not in the generated types yet. */
type ReportRoutes = {
  '/api/reports/{id}': {
    get: {
      parameters: { path: { id: string } }
      responses: {
        200: { content: { 'application/json': { expenses: { id: string; comments: Comment[] }[] } } }
        404: { content: { 'application/json': { code: string } } }
      }
    }
  }
  '/api/reports/{id}/comments': {
    post: {
      parameters: { path: { id: string } }
      requestBody: { content: { 'application/json': { body: string; expenseId: string } } }
      responses: {
        201: { content: { 'application/json': Comment } }
        404: { content: { 'application/json': { code: string } } }
      }
    }
  }
}

const reports = api as unknown as Client<ReportRoutes>

/** What was written about one expense of a report, from the oldest. */
export async function commentsOn(reportId: string, expenseId: string) {
  const { data, error } = await reports.GET('/api/reports/{id}', { params: { path: { id: reportId } } })
  return { data: data?.expenses.find(({ id }) => id === expenseId)?.comments ?? [], error }
}

export function addComment(reportId: string, expenseId: string, body: string) {
  return reports.POST('/api/reports/{id}/comments', { params: { path: { id: reportId } }, body: { body, expenseId } })
}
