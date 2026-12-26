import { useCallback, useEffect, useRef, useState } from 'react'
import { codeOf } from '../../api/errors.ts'

/** What a call of the API gives: never both, and neither for an answer without a body. */
export type Reply<T> = { data?: T | undefined; error?: unknown }

export type Answer<T> = {
  /** What the server said last, or null until it has answered. */
  data: T | null
  /** The code of the refusal, when there is no data. */
  code: string | null
  reload: () => Promise<void>
}

/**
 * What a page asks the server for when it opens, and again after each change. The data stay on the page while they are
 * asked for again. `ask` has to be the same function from one render to the next: another one is another question.
 */
export function useAnswer<T>(ask: () => Promise<Reply<T>>): Answer<T> {
  const [state, setState] = useState<{ data: T | null; code: string | null }>({ data: null, code: null })
  const lastTurn = useRef(0)
  const isOpen = useRef(false)

  const reload = useCallback(async () => {
    // The page has gone, perhaps with its company: nobody waits for an answer.
    if (!isOpen.current) return
    lastTurn.current += 1
    const turn = lastTurn.current
    const { data, error } = await ask()
    // The answer is out of date: another question was asked since, or the page has gone.
    if (turn !== lastTurn.current) return
    setState(data === undefined ? { data: null, code: codeOf(error) } : { data, code: null })
  }, [ask])

  useEffect(() => {
    isOpen.current = true
    void reload()
    return () => {
      isOpen.current = false
      lastTurn.current += 1
    }
  }, [reload])

  return { ...state, reload }
}
