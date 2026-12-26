import { classNames } from '../classNames.ts'
import styles from './Skeleton.module.css'

type SkeletonProps = {
  /** `text` stands for a line of text, `block` for a field, a button or a picture, `circle` for an avatar. */
  shape?: 'text' | 'block' | 'circle'
  /** For a paragraph: the number of lines of text. */
  lines?: number
  /** A number is in pixels. A line of text is as wide as its container unless a width is given. */
  width?: number | string
  height?: number | string
  className?: string | undefined
}

/**
 * A grey shape in the place of content that is on its way, so that the screen does not jump when it arrives. It is
 * hidden from screen readers: put a Spinner or a text beside it to say that the content is loading.
 */
export function Skeleton({ shape = 'text', lines = 1, width, height, className }: SkeletonProps) {
  if (shape === 'text' && lines > 1) {
    return (
      <span aria-hidden="true" className={classNames(styles.lines, className)} style={{ width }}>
        {Array.from({ length: lines }, (_, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a line is its position
          <span key={index} className={classNames(styles.skeleton, styles.text)} style={{ height }} />
        ))}
      </span>
    )
  }
  return (
    <span
      aria-hidden="true"
      className={classNames(styles.skeleton, styles[shape], className)}
      style={{ width, height }}
    />
  )
}
