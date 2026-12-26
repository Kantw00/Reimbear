import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { ChevronDownIcon } from '../../icons/index.ts'
import { classNames } from '../classNames.ts'
import styles from './Menu.module.css'

export type MenuItem = {
  id: string
  label: string
  icon?: ReactNode
  onSelect: () => void
}

type MenuProps = {
  /** What the button shows: a word, or a picture with the `label` below. */
  button: ReactNode
  /** The name of the button for screen readers, when it shows no word or needs more words. */
  label?: string
  items: MenuItem[]
  /** The side of the button that the list lines up with. */
  align?: 'start' | 'end'
  className?: string | undefined
}

function entries(list: HTMLElement | null): HTMLElement[] {
  return [...(list?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
}

/**
 * A button that opens a short list of actions. The arrow keys move through the list and go round, Home and End go
 * to its ends, a letter goes to the next action that starts with it, and Escape closes the list. The focus returns
 * to the button when the list closes.
 */
export function Menu({ button, label, items, align = 'start', className }: MenuProps) {
  // When open: the item that takes the focus first.
  const [open, setOpen] = useState<'first' | 'last' | false>(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const buttonId = useId()
  const listId = useId()

  useEffect(() => {
    if (open === false) return
    entries(list.current)
      .at(open === 'first' ? 0 : -1)
      ?.focus()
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
              role="menuitem"
              tabIndex={-1}
              className={styles.item}
              onClick={() => {
                close()
                item.onSelect()
              }}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
