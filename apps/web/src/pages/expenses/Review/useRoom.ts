import { type RefObject, useLayoutEffect } from 'react'

/** The mark of a bar that stays at the lower edge of the screen, or that stands under the table when that is short. */
export const COVERS = 'data-covers'

/**
 * Puts what belongs to a field where it can be read and pressed: under the field, or above it (`data-above`) when there
 * is no room between the field and the lower bar, as on the last line of the table. What appears there is given as
 * `shows`, null while there is nothing.
 */
export function useRoom(
  field: RefObject<HTMLElement | null>,
  beside: RefObject<HTMLElement | null>,
  shows: string | null,
) {
  useLayoutEffect(() => {
    if (shows === null) return
    const screen = window.visualViewport
    const place = () => {
      if (field.current === null || beside.current === null) return
      const { top, bottom } = field.current.getBoundingClientRect()
      const bar = document.querySelector(`[${COVERS}]`)?.getBoundingClientRect().top ?? Infinity
      const coveredTop = Number.parseFloat(document.documentElement.style.getPropertyValue('--rb-covered-top')) || 0
      // On a phone the keyboard covers a part of the page too.
      const end = Math.min(bar, screen ? screen.offsetTop + screen.height : window.innerHeight)
      const [below, above] = [end - bottom, top - coveredTop]
      const { offsetHeight: height } = beside.current
      beside.current.toggleAttribute('data-above', height > below && above > below)
      // Where neither side has the room, the page goes there.
      if (height > Math.max(below, above)) beside.current.scrollIntoView({ block: 'nearest' })
    }
    place()
    const size = screen ?? window
    size.addEventListener('resize', place)
    return () => size.removeEventListener('resize', place)
  }, [field, beside, shows])
}
