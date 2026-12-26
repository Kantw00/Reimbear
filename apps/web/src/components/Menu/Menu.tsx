import { type KeyboardEvent, type ReactNode, useId, useLayoutEffect, useRef, useState } from 'react'
import { ApproveIcon, ChevronDownIcon } from '../../icons/index.ts'
import { classNames } from '../classNames.ts'
import styles from './Menu.module.css'

export type MenuItem = {
  id: string
  label: string
  icon?: ReactNode
  /** For a list of choices: whether this is the one in use. The list opens with the focus on it. */
  selected?: boolean
  /** The language of the label, when it is not the one of the page. */
  lang?: string
  onSelect: () => void
}

type MenuProps = {
  /** The `id` of the button, for a `<label>` that belongs to it. */
  id?: string | undefined
  /** What the button shows: a word, or a picture with the `label` below. */
  button: ReactNode
  /** The name of the button for screen readers, when it shows no word or needs more words. */
  label?: string
  items: MenuItem[]
  /** The side of the button that the list lines up with. */
  align?: 'start' | 'end'
  className?: string | undefined
}

/** What the list needs beside its own height, in pixels: its distance from the button, and as much from the edge. */
const GAP = 16

function entries(list: HTMLElement | null): HTMLElement[] {
  return [...(list?.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]') ?? [])]
}

/**
 * A button that opens a short list of actions, or of choices when the items say which one is selected. The arrow keys
 * move through the list and go round, Home and End go to its ends, a letter goes to the next item that starts with it,
 * and Escape closes the list. The focus returns to the button when the list closes.
 */
export function Menu({ id, button, label, items, align = 'start', className }: MenuProps) {
  // When open: the item that takes the focus first, unless one is selected.
  const [open, setOpen] = useState<'first' | 'last' | false>(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const ownId = useId()
  const buttonId = id ?? ownId
  const listId = useId()

  // Before the paint, so that the list never shows on the wrong side.
  useLayoutEffect(() => {
    if (open === false) return
    // At the foot of the window the list opens above the button, when there is more room there. This comes before the
    // focus, which would scroll the page to a list that leaves the window.
    if (list.current && trigger.current) {
      const { top, bottom } = trigger.current.getBoundingClientRect()
      const below = window.innerHeight - bottom
      list.current.toggleAttribute('data-above', below < list.current.offsetHeight + GAP && top > below)
    }
    const all = entries(list.current)
    const selected = all.find((item) => item.getAttribute('aria-checked') === 'true')
    const first = selected ?? all.at(open === 'first' ? 0 : -1)
    first?.focus()
    // A press anywhere else closes the list.
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  function close() {
    setOpen(false)
    trigger.current?.focus()
  }

  function onButtonKeyDown(event: KeyboardEvent) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    setOpen(event.key === 'ArrowDown' ? 'first' : 'last')
  }

  function onListKeyDown(event: KeyboardEvent) {
    const all = entries(list.current)
    const index = all.indexOf(document.activeElement as HTMLElement)
    if (event.key === 'Escape') {
      // The list answers Escape itself: a dialog around it stays open.
      event.stopPropagation()
      close()
    } else if (event.key === 'Tab') {
      setOpen(false)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      const next = { ArrowDown: (index + 1) % all.length, ArrowUp: index - 1, Home: 0, End: -1 }[event.key]
      all.at(next)?.focus()
    } else if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const letter = event.key.toLocaleLowerCase()
      const after = [...all.slice(index + 1), ...all.slice(0, index + 1)]
      after.find((item) => item.textContent.trim().toLocaleLowerCase().startsWith(letter))?.focus()
    }
  }

  return (
    <div ref={root} className={classNames(styles.menu, className)}>
      <button
        ref={trigger}
        type="button"
        id={buttonId}
        className={styles.button}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open !== false}
        aria-controls={open === false ? undefined : listId}
        onClick={() => setOpen(open === false ? 'first' : false)}
        onKeyDown={onButtonKeyDown}
      >
        {button}
        <ChevronDownIcon size={20} className={styles.arrow} />
      </button>
      {open !== false && (
        <div
          ref={list}
          role="menu"
          id={listId}
          aria-labelledby={buttonId}
          className={classNames(styles.list, align === 'end' && styles.end)}
          onKeyDown={onListKeyDown}
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              {...(item.selected === undefined
                ? { role: 'menuitem' }
                : { role: 'menuitemradio', 'aria-checked': item.selected })}
              lang={item.lang}
              tabIndex={-1}
              className={styles.item}
              onClick={() => {
                close()
                item.onSelect()
              }}
            >
              {item.icon}
              {item.label}
              {item.selected && <ApproveIcon className={styles.check} />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
