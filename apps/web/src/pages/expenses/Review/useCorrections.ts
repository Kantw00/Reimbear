import { useRef, useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf } from '../../../api/errors.ts'
import type { Change, Expense } from './reviewData.ts'
import type { Seen } from './seen.ts'

type CorrectionsOptions = {
  seen: Seen
  /** One did not go through. */
  onRefused: (expense: Expense, code: string) => Promise<void>
  /** One is saved, but someone else changed the report of the expense as well. */
  onOvertaken: (expense: Expense) => Promise<void>
  /** One was not sent, because the one before it ended in one of these ways. */
  onDropped: (expense: Expense) => void
}

/**
 * Sends the corrections of expenses and keeps what the server answered. Those of one report go one after the other:
 * each is made on what the one before it left, and the versions tell whether anyone else was there.
 */
export function useCorrections({ seen, onRefused, onOvertaken, onDropped }: CorrectionsOptions) {
  const [corrected, setCorrected] = useState<ReadonlyMap<string, Expense>>(new Map())
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set())
  /** The same as is drawn, for whoever cannot wait until the page is drawn again. */
  const newest = useRef(corrected)
  /** The end of the queue of each report, by its id. It gives whether all went well so far. */
  const queues = useRef(new Map<string, Promise<boolean>>())
  /** The id of an expense for each of its corrections that wait or are on their way. */
  const pending = useRef<readonly string[]>([])

  const newestOf = (expense: Expense) => {
    const answer = newest.current.get(expense.id)
    return answer && answer.version > expense.version ? answer : expense
  }

  async function send(expense: Expense, change: Change): Promise<boolean> {
    const now = newestOf(expense)
    const { id, version } = now
    const correction = change(now)
    if (correction === null) return true
    const { data, error } = await api.PATCH('/api/review/expenses/{id}', {
      params: { path: { id } },
      body: { version, ...correction },
    })
    if (!data) {
      await onRefused(expense, codeOf(error))
      return false
    }
    newest.current = new Map([...newest.current, [id, data]])
    setCorrected(newest.current)
    if (seen.follow(data, version)) return true
    await onOvertaken(data)
    return false
  }

  function sendAfter(before: Promise<boolean>, expense: Expense, change: Change): Promise<boolean> {
    return before.then((isWell) => {
      if (isWell) return send(expense, change)
      onDropped(expense)
      return false
    })
  }

  function correct(expense: Expense, change: Change): void {
    const { id, report } = expense
    const before = queues.current.get(report.id)
    if (before === undefined && change(newestOf(expense)) === null) return
    const setPending = (ids: readonly string[]) => {
      pending.current = ids
      setSaving(new Set(ids))
    }
    const sent = before === undefined ? send(expense, change) : sendAfter(before, expense, change)
    const turn = sent.finally(() => {
      if (queues.current.get(report.id) === turn) queues.current.delete(report.id)
      setPending(pending.current.toSpliced(pending.current.indexOf(id), 1))
    })
    queues.current.set(report.id, turn)
    setPending([...pending.current, id])
  }

  return {
    corrected,
    saving,
    correct,
    /** Waits for what is on its way. Gives whether all of it went through, and nobody else was there. */
    settle: async () => (await Promise.all(queues.current.values())).every(Boolean),
  }
}
