import type { ReactNode } from 'react'

export type SceneProps = {
  /** What the picture shows, for screen readers. Without it, the picture is hidden from them. */
  title?: string | undefined
  className?: string | undefined
}

/** The frame of a bear scene: a picture of 320 by 240 on a ground of its own. */
export function Scene({ ground, title, className, children }: SceneProps & { ground: string; children: ReactNode }) {
  return (
    <svg
      className={className}
      viewBox="0 0 320 240"
      role={title === undefined ? undefined : 'img'}
      aria-label={title}
      aria-hidden={title === undefined ? true : undefined}
      focusable="false"
    >
      <rect width="320" height="240" fill={ground} />
      {children}
    </svg>
  )
}
