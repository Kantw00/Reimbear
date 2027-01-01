import type { paths } from '@reimbear/api-types'
import type { ReportState } from '@reimbear/core'
import { api, currentUserId } from '../../../api/client.ts'
import { codeOf } from '../../../api/errors.ts'

type Queue = paths['/api/approvals']['get']['responses'][200]['content']['application/json']

/** A report that waits for the decision of the person who asks. */
export type Waiting = Queue['reports'][number]
/** One version of it. One that comes back after a change has another. */
export type Version = Pick<Waiting, 'id' | 'version'>
export const isSameVersion = (one: Version, other: Version) => one.id === other.id && one.version === other.version

/**
 * Whether it has to be opened before it is decided: something was found, or a limit could not be checked, because a fact
 * is missing. The second is no mark against anybody, and it is not "within the rules" either.
 */
export const needsLook = ({ flagged, notChecked }: Pick<Waiting, 'flagged' | 'notChecked'>) => flagged || notChecked

export type FindingKind = Waiting['findings'][number]['kind']

/** The report as whoever decides reads it. */
export type WholeReport = paths['/api/reports/{id}']['get']['responses'][200]['content']['application/json']
export type SentExpense = WholeReport['expenses'][number]
export type SentFinding = SentExpense['findings'][number]
/** A field that its owner changed after the reading, confirmed, or typed. `read` is null when nothing was read. */
export type ChangedField = NonNullable<SentFinding['detail']>['fields'][number]
export type Comment = WholeReport['comments'][number]

export const readReport = (id: string) => api.GET('/api/reports/{id}', { params: { path: { id } } })

/**
 * Writes a comment on a report, or on one of its expenses. The answer is the comment, or the code of the refusal.
 * `commentId` stays the same for as long as the same comment is tried, so that a lost answer makes no second one.
 */
export async function sendComment(
  id: string,
  commentId: string,
  body: string,
  expenseId?: string,
): Promise<Comment | string> {
  const { data, error } = await api.POST('/api/reports/{id}/comments', {
    params: { path: { id } },
    body: { id: commentId, body, ...(expenseId !== undefined && { expenseId }) },
  })
  return data ?? codeOf(error)
}

/** All that waits, to the end of the list: what is ticked together and the number in the menu are about all of it. */
export async function everyWaiting(): Promise<{ data?: Waiting[]; error?: unknown }> {
  const all: Waiting[] = []
  let before: string | null = null
  do {
    const query: { limit: number; before?: string } = { limit: 100, ...(before !== null && { before }) }
    const { data, error }: { data?: Queue; error?: unknown } = await api.GET('/api/approvals', { params: { query } })
    if (data === undefined) return { error }
    all.push(...data.reports)
    before = data.next
  } while (before)
  return { data: all }
}

export type Decision = 'approve' | 'refuse' | 'ask-correction'
export type Decided = { state: ReportState }

const DECIDED = { approve: 'approved', refuse: 'refused', 'ask-correction': 'correction' } as const

/** Where the report went when the decision had arrived and only its answer was lost, or null when it did not arrive. */
async function whereItWent(
  action: Decision,
  { id, round }: Pick<WholeReport, 'id' | 'round'>,
): Promise<Decided | null> {
  const { data } = await readReport(id)
  const isMine = data?.approvals.some(
    (each) => each.round === round && each.by.userId === currentUserId() && each.decision === DECIDED[action],
  )
  return data && isMine ? { state: data.state } : null
}

/** Decides on the version that the person has read. The answer is where the report went, or the code of the refusal. */
export async function decide(
  action: Decision,
  { id, version, round }: Pick<WholeReport, 'id' | 'version' | 'round'>,
  reason?: string,
): Promise<Decided | string> {
  const request = { params: { path: { id } }, body: { version, ...(reason !== undefined && { reason }) } }
  const { data, error } = await {
    approve: () => api.POST('/api/approvals/{id}/approve', request),
    refuse: () => api.POST('/api/approvals/{id}/refuse', request),
    'ask-correction': () => api.POST('/api/approvals/{id}/ask-correction', request),
  }[action]()
  if (data) return data
  const code = codeOf(error)
  return ((code === 'UNKNOWN' || code === 'ALREADY_DECIDED') && (await whereItWent(action, { id, round }))) || code
}

/** The most that the server takes at once. */
const TOGETHER = 50

/**
 * Approves several, and tells what became of each: null for one that is approved, else why not. `problem` is the code
 * of a request that failed as a whole: what it asked for is then in no result.
 */
export async function approveTogether(
  chosen: readonly Waiting[],
): Promise<{ results: Map<string, string | null>; problem: string | null }> {
  const results = new Map<string, string | null>()
  for (let start = 0; start < chosen.length; start += TOGETHER) {
    const part = chosen.slice(start, start + TOGETHER).map(({ id, version }) => ({ id, version }))
    const { data, error } = await api.POST('/api/approvals/approve', { body: { reports: part } })
    if (data === undefined) return { results, problem: codeOf(error) }
    for (const { id, code } of data.results) results.set(id, code)
  }
  return { results, problem: null }
}
