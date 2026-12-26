import { type RefObject, useLayoutEffect } from 'react'

/**
 * Tells the page how much of its upper or lower edge an element covers, for as long as the element is there and
 * `covers` is true: a banner that stays at the top of the screen, messages that float at the bottom, or a bar of the
 * page that stays at the bottom. The page keeps that much clear when it scrolls to a control that takes the focus
 * (`scroll-padding` in global.css), so that the control is not hidden under what covers the edge. A bar has a measure
 * of its own: messages stand above it, and what they cover counts it too, while dialogs lie over it.
 */
export function useCoveredEdge(edge: 'top' | 'bottom' | 'bar', cover: RefObject<HTMLElement | null>, covers = true) {
  useLayoutEffect(() => {
    const element = cover.current
    if (element === null || !covers) return
    const root = document.documentElement
    const property = `--rb-covered-${edge}`
    const measure = () => root.style.setProperty(property, `${element.offsetHeight}px`)
    measure()
    // The height follows the width of the screen, the size of the text and what the element holds.
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(element)
    return () => {
      observer?.disconnect()
      root.style.removeProperty(property)
    }
  }, [edge, cover, covers])
}
