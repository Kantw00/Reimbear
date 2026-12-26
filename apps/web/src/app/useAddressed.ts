import { type RefObject, useEffect, useRef } from 'react'
import { useLocation } from 'react-router'

/**
 * Leads to a part of the page that the address names, as in `/account#notices`. The browser looks for it before the
 * page has its answers, so this does it once the part is there. Give the reference to an element that has the `id` and
 * can take the focus.
 */
export function useAddressed<Part extends HTMLElement>(id: string, isThere = true): RefObject<Part | null> {
  const { hash } = useLocation()
  const part = useRef<Part>(null)
  const isNamed = isThere && hash === `#${id}`
  useEffect(() => {
    if (isNamed) part.current?.focus()
  }, [isNamed])
  return part
}
