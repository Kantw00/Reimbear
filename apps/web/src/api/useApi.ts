import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { codeOf } from './errors.ts'

type Answer<Data> = { data?: Data | undefined; error?: unknown }

type ApiState<Data> = {
  /** The last good answer, or null until there is one. It stays while the API is asked again, and when that fails. */
  data: Data | null
  /** The code of the last answer when it was a refusal, for `useErrorText`. */
  code: string | null
  loading: boolean
  /** Asks again, for example after a change. */
  reload: () => Promise<void>
}

type Held<Data> = Omit<ApiState<Data>, 'reload'> & { dependencies: readonly unknown[] }

const isSame = (one: readonly unknown[], other: readonly unknown[]) =>
  one.length === other.length && one.every((value, index) => Object.is(value, other[index]))

/**
 * Asks the API when the page opens, and again each time a dependency changes, as `useEffect` does. An answer that comes
 * after the page moved on to something else is dropped, and what was known of the first thing is never shown for the
 * next.
 */
export function useApi<Data>(call: () => Promise<Answer<Data>>, dependencies: readonly unknown[]): ApiState<Data> {
  const [held, setHeld] = useState<Held<Data>>({ data: null, code: null, loading: true, dependencies })
  let shown = held
  if (!isSame(held.dependencies, dependencies)) {
    shown = { data: null, code: null, loading: true, dependencies }
    setHeld(shown)
  }

  const latest = useRef(call)
  useEffect(() => {
    latest.current = call
  })

  const lastTurn = useRef(0)
  const reload = useCallback(async () => {
    lastTurn.current += 1
    const turn = lastTurn.current
    setHeld((now) => (now.loading ? now : { ...now, loading: true }))
    // `api` does not throw for a request that fails, but an answer can still break off while it arrives.
    const { data, error } = await latest.current().catch((reason: unknown): Answer<Data> => ({ error: codeOf(reason) }))
    if (turn !== lastTurn.current) return
    setHeld((now) =>
      error === undefined
        ? { ...now, data: data ?? null, code: null, loading: false }
        : { ...now, code: codeOf(error), loading: false },
    )
  }, [])

  // The list is the same object until one of its values changes.
  const current = shown.dependencies
  // biome-ignore lint/correctness/useExhaustiveDependencies: a changed dependency is what asks again
  useEffect(() => {
    void reload()
    return () => {
      lastTurn.current += 1
    }
  }, [current, reload])

  const { data, code, loading } = shown
  return { data, code, loading, reload }
}

/**
 * Asks again every so many milliseconds, counted from the end of the last answer, and stops with `null`. The first
 * question is not asked here: `useApi` does it. While the tab is hidden nothing is asked; what was due is asked when the
 * person comes back.
 */
export function usePolling(ask: () => unknown, every: number | null): void {
  const askNow = useEffectEvent(ask)
  useEffect(() => {
    if (every === null) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false
    let isDue = false

    const wait = () => {
      timer = setTimeout(turn, every)
    }
    async function turn() {
      isDue = document.visibilityState === 'hidden'
      if (isDue) return
      await askNow()
      if (!stopped) wait()
    }
    const onReturn = () => {
      if (isDue && document.visibilityState === 'visible') void turn()
    }

    wait()
    document.addEventListener('visibilitychange', onReturn)
    return () => {
      stopped = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onReturn)
    }
  }, [every])
}
