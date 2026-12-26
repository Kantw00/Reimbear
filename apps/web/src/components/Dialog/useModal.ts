import { type KeyboardEvent as ReactKeyboardEvent, type RefObject, useLayoutEffect } from 'react'

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled], [type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

/**
 * Marks a part of the page that stays within reach while a dialog is open: the region of short messages, which may
 * tell what the dialog just did. It has to be a child of the body of its own.
 */
export const OVER_MODAL = 'data-over-modal'

/** The controls that the Tab key stops at. A group of radio buttons is one stop: the one that is chosen. */
function tabStops(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((element) => {
    if (!(element instanceof HTMLInputElement) || element.type !== 'radio' || element.checked) return true
    return container.querySelector(`input[type="radio"][name="${CSS.escape(element.name)}"]:checked`) === null
  })
}

/** The Tab stops of the parts that stay within reach, such as the button that dismisses a message. */
function stopsOverModal(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(`body > [${OVER_MODAL}]`)].flatMap(tabStops)
}

/**
 * Makes an element that is on the page a modal one, for as long as it is there: the focus goes in and stays in,
 * the rest of the page cannot be reached, Escape asks to close, and the focus returns to where it was. When the control
 * that has the focus goes away, the element takes it. The element
 * has to be outside the root of the app, in a branch of the body of its own, so that everything else can be set
 * aside. It needs `tabIndex={-1}`, to take the focus itself when it holds no control.
 *
 * A part marked with `OVER_MODAL` is not set aside. The Tab key goes round the modal element and then round the
 * controls of such parts, so that a message shown over a dialog can be dismissed from the keyboard.
 *
 * The element must not have `aria-modal="true"`. With it a browser hides from screen readers all that is outside
 * the element, the marked parts too: a message raised while a dialog is open would be neither announced nor found.
 * `inert` on the rest of the page already says what that attribute says, and leaves the marked parts out.
 */
export function useModal(modal: RefObject<HTMLElement | null>, onClose: () => void) {
  useLayoutEffect(() => {
    const element = modal.current
    if (element === null) return
    const opener = document.activeElement
    const setAside = [...document.body.children].filter(
      (other) => !other.contains(element) && !other.hasAttribute('inert') && !other.hasAttribute(OVER_MODAL),
    )
    for (const other of setAside) other.setAttribute('inert', '')
    const [first = element] = tabStops(element)
    first.focus()

    // The Tab key goes round the controls of the modal element, then round those of the parts that stay within
    // reach. Inside each of them the browser's own order is right; where it would leave, the round is closed here.
    function keepFocus(event: KeyboardEvent) {
      if (event.key !== 'Tab' || element === null) return
      const inside = tabStops(element)
      const onModalItself = document.activeElement === element
      // From the modal element itself, Tab goes to its first control by itself, and Shift+Tab leaves as from it.
      if (onModalItself && inside.length > 0 && !event.shiftKey) return
      const rounds = [inside.length > 0 ? inside : [element], stopsOverModal()].filter((stops) => stops.length > 0)
      const current = onModalItself ? rounds[0]?.[0] : document.activeElement
      const at = rounds.findIndex((stops) => stops.some((stop) => stop === current))
      const leaves = event.shiftKey ? rounds[at]?.[0] : rounds[at]?.at(-1)
      if (at === -1 || current !== leaves) return
      const next = rounds[(at + (event.shiftKey ? rounds.length - 1 : 1)) % rounds.length]
      event.preventDefault()
      ;(event.shiftKey ? next?.at(-1) : next?.[0])?.focus()
    }
    document.addEventListener('keydown', keepFocus)

    // A control that is taken away or disabled while it has the focus leaves it to nobody, and the Escape key with it.
    const watch = new MutationObserver(() => {
      const holder = document.activeElement
      const isLost = holder === null || holder === document.body
      if (isLost || (element.contains(holder) && holder.matches(':disabled'))) element.focus()
    })
    watch.observe(element, { childList: true, subtree: true, attributeFilter: ['disabled'] })

    return () => {
      watch.disconnect()
      document.removeEventListener('keydown', keepFocus)
      for (const other of setAside) other.removeAttribute('inert')
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [modal])

  /** For the modal element itself. */
  function onKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    onClose()
  }

  return { onKeyDown }
}
