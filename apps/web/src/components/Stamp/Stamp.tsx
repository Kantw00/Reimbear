import { classNames } from '../classNames.ts'
import styles from './Stamp.module.css'

type StampProps = {
  /** Width and height, in pixels. Without it, the style sheet decides: 96 px unless a screen says otherwise. */
  size?: number
  className?: string | undefined
}

/**
 * The mark of something that went well: it lands like a rubber stamp, once, in under half a second. It is only a
 * picture, so the screen also says in words what went well. What it lands beside never moves.
 */
export function Stamp({ size, className }: StampProps) {
  return (
    <span
      className={classNames(styles.stamp, className)}
      style={size === undefined ? undefined : { width: size, height: size }}
      aria-hidden="true"
      data-stamp
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M5 12.5l4.5 4.5L19 7.5" />
      </svg>
    </span>
  )
}
