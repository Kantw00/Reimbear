import { useState } from 'react'

/** The boxes that are ticked in one list, by the id of the expense. */
export function useTicks() {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const untick = (ids: readonly string[]) => setTicked((now) => new Set([...now].filter((id) => !ids.includes(id))))
  return {
    has: (id: string) => ticked.has(id),
    tick: (id: string, on: boolean) => (on ? setTicked((now) => new Set([...now, id])) : untick([id])),
    /** For what was done with these. A request that failed leaves its boxes ticked, to try again. */
    untick,
  }
}
