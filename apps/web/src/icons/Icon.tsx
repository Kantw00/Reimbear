import type { ReactNode } from 'react'

export type IconProps = {
  /** Width and height, in pixels. */
  size?: number
  className?: string | undefined
}

/**
 * The frame of every icon: shapes drawn on a 24 px grid as a 2 px line with round ends and corners, without a fill,
 * in the colour of the text around them. An icon is hidden from screen readers: the word beside it, or the name of
 * the button that holds it, says what it means.
 */
export function Icon({ size = 24, className, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}
