import { api } from '../../../api/client.ts'
import { codeOf } from '../../../api/errors.ts'
import {
  type Changes,
  type Content,
  changesBetween,
  type Dropped,
  type Expense,
  type FormContext,
  isSame,
} from './form.ts'
import { droppedBetween, heldAfter, heldOf } from './held.ts'

/** How long a person stops typing before what they typed is saved. */
const PAUSE = 800

/** After these the page no longer holds the expense as it is, and saving again would write over it. */
const FINAL = [
  'CHANGED_MEANWHILE',
  'REPORT_NOT_DRAFT',
  'EXPENSE_IN_REPORT',
  'NOT_FOUND',
  'UNKNOWN_EXPENSE',
  'ID_ALREADY_USED',
]

export const isFinal = (code: string | null): boolean => code !== null && FINAL.includes(code)

export type News =
  | { state: 'untouched' | 'waiting' | 'saving' }
  | { state: 'saved'; expense: Expense; dropped: Dropped | null }
  | { state: 'failed'; code: string }

type SaverOptions = {
  id: string
  /** Of the company in which the expense was begun, whichever the tab is in when a request leaves. */
  headers: Record<string, string>
  /** The expense on the server, or null for a new one. */
  stored: Expense | null
  /** What the server has of it, or what a form holds that nobody has touched. */
  saved: Content
  /** What is to be saved now, given what the server has. */
  current: (held: Content) => Content
  context: () => FormContext
  tell: (news: News) => void
}

/**
 * Saves an expense while it is typed: one request at a time, each with what changed since the last one. An answer that
 * is lost makes neither a second expense nor a false conflict: the id is made here, and before anything is sent again
 * the server is asked what it has.
 */
export function createSaver({ id, headers, stored, saved, current, context, tell }: SaverOptions) {
  let expense = stored
  let known = saved
  /** What was sent when no answer came, and what the server then holds if it arrived. */
  let unsure: { sent: Changes; expected: Content } | null = null
  /** Until the person changes something, what the form proposes is not theirs. */
  let isTouched = false
  /** The server refused for good. */
  let isOver = false
  let isClosed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let queue: Promise<unknown> = Promise.resolve()

  // Without an answer nobody knows what the server has, even when what was typed was taken back.
  const isDirty = () => !isClosed && isTouched && (unsure !== null || !isSame(known, current(known)))

  function schedule() {
    const wasWaiting = timer !== undefined
    clearTimeout(timer)
    timer = undefined
    if (isOver) return
    if (!isDirty()) {
      // What was typed was taken back before it was saved.
      if (wasWaiting) tell(expense ? { state: 'saved', expense, dropped: null } : { state: 'untouched' })
      return
    }
    tell({ state: 'waiting' })
    timer = setTimeout(() => void save(), PAUSE)
  }

  /** Saves now, with what the form proposes. Gives the expense as the server has it, or null when it is not there. */
  function save(reportId?: string | null): Promise<Expense | null> {
    clearTimeout(timer)
    timer = undefined
    const turn = queue.then(() => (expense === null ? create(reportId) : change(expense, reportId)))
    queue = turn
    return turn
  }

  async function create(reportId: string | null | undefined): Promise<Expense | null> {
    if (isOver || isClosed) return null
    const sent = current(known)
    if (isSame(known, sent)) return null
    tell({ state: 'saving' })
    const { data, error, response } = await api.POST('/api/expenses', {
      headers,
      body: { id, ...changesBetween({} as Content, sent), ...(reportId && { reportId }) },
    })
    if (!data) return fail(codeOf(error))
    // 200: an earlier request had arrived after all, with what was typed until then.
    const isFirst = response.status === 201
    accept(data, isFirst ? sent : heldOf(data, context()), null)
    return isFirst ? data : change(data, reportId)
  }

  async function change(before: Expense, reportId: string | null | undefined): Promise<Expense | null> {
    if (isOver || isClosed) return null
    let held = before
    if (unsure) {
      tell({ state: 'saving' })
      const { data, error } = await api.GET('/api/expenses/{id}', { headers, params: { path: { id } } })
      if (!data) return fail(codeOf(error))
      if (isClosed) return null
      if (data.version !== before.version) {
        const found = heldOf(data, context())
        if (!isSame(unsure.expected, found)) return fail('CHANGED_MEANWHILE')
        accept(data, found, droppedBetween(before, data, unsure.sent, context().home))
        held = data
      }
      unsure = null
    }
    const content = current(known)
    const changes = changesBetween(known, content)
    if (held.missing.includes('lines') && content.lines?.length) changes.lines = content.lines
    const moves = reportId !== undefined && reportId !== held.reportId
    if (Object.keys(changes).length === 0 && !moves) {
      tell({ state: 'saved', expense: held, dropped: null })
      return held
    }
    tell({ state: 'saving' })
    const expected = heldAfter(known, changes, context())
    const { data, error } = await api.PATCH('/api/expenses/{id}', {
      headers,
      params: { path: { id } },
      body: { version: held.version, ...changes, ...(moves && { reportId }) },
    })
    if (!data) {
      const code = codeOf(error)
      if (code === 'UNKNOWN' || code === 'SERVER_ERROR') unsure = { sent: changes, expected }
      return fail(code)
    }
    const { dropped, ...after } = data
    accept(after, expected, dropped)
    return after
  }

  function accept(answer: Expense, content: Content, dropped: Dropped | null) {
    expense = answer
    known = content
    tell({ state: 'saved', expense: answer, dropped })
    // Something was typed in the meantime.
    if (timer === undefined) schedule()
  }

  function fail(code: string): null {
    if (FINAL.includes(code)) isOver = true
    tell({ state: 'failed', code })
    return null
  }

  return {
    /** The person changed something. */
    touch: () => {
      isTouched = true
      schedule()
    },
    schedule,
    save,
    /** Whether the person typed something that the server could take and does not have. */
    isDirty,
    open: () => {
      isClosed = false
    },
    /** The expense was sent, or its page is gone. Nothing of it is saved any more. */
    close: () => {
      clearTimeout(timer)
      timer = undefined
      isClosed = true
    },
  }
}
