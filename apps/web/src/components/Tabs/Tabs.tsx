import { type KeyboardEvent, type ReactNode, useId, useRef, useState } from 'react'
import { classNames } from '../classNames.ts'
import styles from './Tabs.module.css'

export type Tab = {
  id: string
  label: string
  /** What the tab shows. Only the content of the selected tab is on the page. */
  content: ReactNode
}

type TabsProps = {
  /** What the tabs divide, as in "Company settings". It names the list of tabs for screen readers. */
  label: string
  tabs: Tab[]
  /** The tab on show, when the screen decides it, for example from the address. Without it, the tabs remember. */
  selected?: string | undefined
  onSelect?: ((id: string) => void) | undefined
  className?: string | undefined
}

/**
 * Parts of one subject, one at a time. The arrow keys move between the tabs and show each one at once; Home and End
 * go to the first and the last; the Tab key goes from the selected tab to its content.
 */
export function Tabs({ label, tabs, selected, onSelect, className }: TabsProps) {
  const id = useId()
  const [remembered, setRemembered] = useState(tabs[0]?.id)
  const list = useRef<HTMLDivElement>(null)
  const current = tabs.find((tab) => tab.id === (selected ?? remembered)) ?? tabs[0]

  function select(tab: Tab) {
    setRemembered(tab.id)
    onSelect?.(tab.id)
  }

  function onKeyDown(event: KeyboardEvent, index: number) {
    const last = tabs.length - 1
    const next = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    }[event.key]
    const tab = next === undefined ? undefined : tabs[next]
    if (next === undefined || tab === undefined) return
    event.preventDefault()
    select(tab)
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus()
  }

  return (
    <div className={classNames(styles.tabs, className)}>
      <div ref={list} role="tablist" aria-label={label} className={styles.list}>
        {tabs.map((tab, index) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`${id}-tab-${tab.id}`}
            aria-selected={tab === current}
            aria-controls={tab === current ? `${id}-panel` : undefined}
            tabIndex={tab === current ? 0 : -1}
            className={styles.tab}
            onClick={() => select(tab)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {current && (
        <div
          key={current.id}
          role="tabpanel"
          id={`${id}-panel`}
          aria-labelledby={`${id}-tab-${current.id}`}
          // The panel takes the focus, so that the Tab key reaches a content that has no control of its own.
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a tab panel is a stop of the Tab key
          tabIndex={0}
          className={styles.panel}
        >
          {current.content}
        </div>
      )}
    </div>
  )
}
