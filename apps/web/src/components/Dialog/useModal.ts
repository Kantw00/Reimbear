import { type KeyboardEvent, type RefObject, useLayoutEffect } from 'react'

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled], [type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

/** The controls that the Tab key stops at. A group of radio buttons is one stop: the one that is chosen. */
function tabStops(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((element) => {
    if (!(element instanceof HTMLInputElement) || element.type !== 'radio' || element.checked) return true
    return container.querySelector(`input[type="radio"][name="${CSS.escape(element.name)}"]:checked`) === null
  })
}

/**
 * Makes an element that is on the page a modal one, for as long as it is there: the focus goes in and stays in,
 * the rest of the page cannot be reached, Escape asks to close, and the focus returns to where it was. The element
 * has to be outside the root of the app, in a branch of the body of its own, so that everything else can be set
 * aside. It needs `tabIndex={-1}`, to take the focus itself when it holds no control.
 */
export function useModal(modal: RefObject<HTMLElement | null>, onClose: () => void) {
  useLayoutEffect(() => {
    const element = modal.current
    if (element === null) return
    const opener = document.activeElement
    const setAside = [...document.body.children].filter(
      (other) => !other.contains(element) && !other.hasAttribute('inert'),
    )
    for (const other of setAside) other.setAttribute('inert', '')
    const [first = element] = tabStops(element)
    first.focus()
    return () => {
      for (const other of setAside) other.removeAttribute('inert')
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [modal])

  /** For the modal element itself. */
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onClose()
      return
    }
    if (event.key !== 'Tab') return
    const stops = tabStops(event.currentTarget)
    const first = stops[0] ?? event.currentTarget
    const last = stops.at(-1) ?? event.currentTarget
    const current = document.activeElement
    if (event.shiftKey && (current === first || current === event.currentTarget)) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && current === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return { onKeyDown }
}
