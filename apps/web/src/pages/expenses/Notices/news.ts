import { useSyncExternalStore } from 'react'
import type { Notice } from './kinds.tsx'

/** How many notices are unread, and the id of the latest one. */
export type News = { unread: number; latest: string | null }

/**
 * What the server said last, to the bell or to the page of the notices. Both read it here, so that they count the same.
 * Null until one of them had an answer.
 */
let news: News | null = null
const listeners = new Set<() => void>()

export function tellNews(next: News | null): void {
  news = next
  for (const listener of listeners) listener()
}

/** For notices that were read just now: the server is asked again, and says the same. */
export function countRead(which: { ids: string[] } | { all: true }): void {
  if (news !== null) tellNews({ ...news, unread: 'all' in which ? 0 : Math.max(0, news.unread - which.ids.length) })
}

export const newsOf = ({ notices, unread }: { notices: readonly Notice[]; unread: number }): News => ({
  unread,
  latest: notices[0]?.id ?? null,
})

export function useNews(): News | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    () => news,
  )
}
