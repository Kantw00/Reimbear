import { type RefObject, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router'

/** Marks a line with the id of its item, by which the focus finds it. */
export const ITEM = 'data-item'

/** The items of the list that the person saw last, in its order. */
let lastList: readonly string[] = []

/** What a page that deleted something says to the one that it leads back to: the ids that its line can have. */
export type AfterDeletion = { deleted: readonly string[] }

function deletedIn(state: unknown): readonly string[] | null {
  const deleted = typeof state === 'object' && state !== null && 'deleted' in state ? state.deleted : null
  return Array.isArray(deleted) ? deleted : null
}

/** The items around one that is gone: those after it, then those before it, each from the nearest. */
function around(deleted: readonly string[]): string[] {
  const at = lastList.findIndex((id) => deleted.includes(id))
  return at === -1 ? [] : [...lastList.slice(at + 1), ...lastList.slice(0, at).reverse()]
}

/**
 * Keeps the order of a list for the pages that it leads to. When one of them deleted an item and came back, the focus
 * goes to the line that took its place, or else to `title`.
 */
export function useListOf(ids: readonly string[] | null, title: RefObject<HTMLElement | null>): void {
  const { state } = useLocation()
  // Read before this list takes the place of the one that held the item.
  const [near] = useState(() => {
    const deleted = deletedIn(state)
    return deleted && around(deleted)
  })
  const isThere = ids !== null
  const hasLanded = useRef(near === null)
  useEffect(() => {
    if (!isThere || hasLanded.current) return
    hasLanded.current = true
    const lines = (near ?? []).map((id) => document.querySelector<HTMLElement>(`[${ITEM}="${id}"] :is(a, button)`))
    const target = lines.find((line) => line !== null) ?? title.current
    target?.focus()
  }, [isThere, near, title])

  const order = ids?.join() ?? null
  useEffect(() => {
    if (order !== null) lastList = order.split(',')
  }, [order])
}
