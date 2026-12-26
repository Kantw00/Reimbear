import type { paths } from '@reimbear/api-types'
import { api } from '../../../api/client.ts'

type Answer<Path extends keyof paths, Method extends keyof paths[Path]> = paths[Path][Method] extends {
  responses: { 200: { content: { 'application/json': infer Body } } }
}
  ? Body
  : never
type Whole = Answer<'/api/reports/{id}', 'get'>
type Sending = paths['/api/expenses/submit']['post']['requestBody']['content']['application/json']

export type DraftReport = Pick<Answer<'/api/reports', 'get'>['reports'][number], 'id' | 'title' | 'single'>

/** What this page needs of a report, or of an expense that was sent on its own, which no page calls a report. */
export type ReportOfExpense = Pick<Whole, 'id' | 'title' | 'single' | 'state' | 'waitingFor'> & {
  steps: { reason: string | null; by: Pick<NonNullable<Whole['steps'][number]['by']>, 'name'> | null }[]
}

/** What became of an expense that was to be sent: `reportId` is null when it was not, and `code` says why. */
export type SubmitResult = Answer<'/api/expenses/submit', 'post'>['results'][number]

export const draftReports = () => api.GET('/api/reports', { params: { query: { state: 'draft', limit: 100 } } })

export const readReport = (id: string) => api.GET('/api/reports/{id}', { params: { path: { id } } })

/** Sends one expense on its own. One that was sent already answers as the first time. */
export const sendAlone = (
  expense: Sending['expenses'][number],
  explanations: NonNullable<Sending['explanations']>,
  headers: Record<string, string>,
) => api.POST('/api/expenses/submit', { headers, body: { expenses: [expense], explanations } })
