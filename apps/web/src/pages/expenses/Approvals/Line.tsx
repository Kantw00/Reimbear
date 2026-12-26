import type { ReactNode } from 'react'
import { Link } from 'react-router'
import styles from './Line.module.css'

type LineProps = {
  id: string
  name: string
  /** Where the whole line leads, or what a press on it does. With neither, there is nothing to open. */
  to?: string | undefined
  onOpen?: () => void
  current?: boolean
  tick?: ReactNode
  /** What it is, in a few words. */
  about: ReactNode
  /** What was found, or for whom it is decided. */
  marks?: ReactNode
  amount: ReactNode
  /** What stands at the end of the line. */
  end?: ReactNode
  /** What stands under the line. */
  children?: ReactNode
}

/** One item of a list: one line on a computer, two or three short ones on a phone. */
export function Line({ id, name, to, onOpen, current = false, tick, about, marks, amount, end, children }: LineProps) {
  return (
    <li data-line={id}>
      <div
        className={styles.line}
        data-current={current || undefined}
        data-opens={to !== undefined || !!onOpen || undefined}
      >
        {tick}
        {to !== undefined ? (
          <Link to={to} className={styles.name} data-opener>
            {name}
          </Link>
        ) : onOpen ? (
          <button
            type="button"
            className={styles.name}
            data-opener
            aria-current={current || undefined}
            onClick={onOpen}
          >
            {name}
          </button>
        ) : (
          <span className={styles.name}>{name}</span>
        )}
        <span className={styles.about}>{about}</span>
        {marks && <span className={styles.marks}>{marks}</span>}
        <span className={styles.amount}>{amount}</span>
        {end && <span className={styles.end}>{end}</span>}
      </div>
      {children}
    </li>
  )
}

type LinesProps = {
  label: string
  /** The list stands beside something else, and has little room at any width. */
  compact?: boolean
  children: ReactNode
}

export function Lines({ label, compact = false, children }: LinesProps) {
  return (
    <div className={styles.lines}>
      <ul aria-label={label} data-compact={compact || undefined}>
        {children}
      </ul>
    </div>
  )
}
