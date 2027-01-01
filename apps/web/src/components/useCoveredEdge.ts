import { type RefObject, useLayoutEffect } from 'react'

/** Marks a bar that stays at the lower edge of the screen, for global.css. */
const BAR = 'data-edge-bar'

/**
 * Tells the page how much of its upper or lower edge an element covers, for as long as the element is there and
 * `covers` is true: a banner that stays at the top of the screen, messages that float at the bottom, or a bar of the
 * page that stays at the bottom. The page keeps that much clear when it scrolls to a control that takes the focus
 * (`scroll-padding` in global.css), so that the control is not hidden under what covers the edge. A bar has a measure
 * of its own: messages stand above it, and what they cover counts it too, while dialogs lie over it. It is also marked,
 * and global.css then keeps its controls clear of what a phone draws over the lower edge of the screen.
 */
export function useCoveredEdge(edge: 'top' | 'bottom' | 'bar', cover: RefObject<HTMLElement | null>, covers = true) {
  useLayoutEffect(() => {
    const element = cover.current
    if (element === null || !covers) return
    const root = document.documentElement
    const property = `--rb-covered-${edge}`
    if (edge === 'bar') element.setAttribute(BAR, '')
    const measure = () => root.style.setProperty(property, `${element.offsetHeight}px`)
    measure()
    // The height follows the width of the screen, the size of the text, what the element holds, and its padding: that of
    // the messages grows when a bar of the page appears under them.
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(element, { box: 'border-box' })
    return () => {
      observer?.disconnect()
      root.style.removeProperty(property)
      if (edge === 'bar') element.removeAttribute(BAR)
    }
  }, [edge, cover, covers])
}
