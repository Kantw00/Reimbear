import { useState } from 'react'
import type { Home } from './load.ts'

/** What left the page since it was loaded, until it is loaded again: nothing more can be done with it meanwhile. */
export function useGone(home: Home) {
  const [gone, setGone] = useState<{ of: Home; ids: ReadonlySet<string> }>({ of: home, ids: new Set() })
  return {
    isGone: (id: string) => gone.of === home && gone.ids.has(id),
    leave: (ids: readonly string[]) =>
      setGone((now) => ({ of: home, ids: new Set([...(now.of === home ? now.ids : []), ...ids]) })),
  }
}

export type Gone = ReturnType<typeof useGone>
