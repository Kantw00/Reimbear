import type { ComponentProps, ReactNode } from 'react'
import { classNames } from '../classNames.ts'
import styles from './Badge.module.css'

type BadgeProps = ComponentProps<'span'> & {
  /** `accent` for work in progress; `success`, `warning` and `danger` for approved, to check and refused. */
  tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger'
  /** An icon shown before the word, where there is room. */
  icon?: ReactNode
}

/** A status label. It always carries a word: the colour only supports it. */
export function Badge({ tone = 'neutral', icon, className, children, ...rest }: BadgeProps) {
  return (
    <span {...rest} className={classNames(styles.badge, styles[tone], className)}>
      {icon}
      {children}
    </span>
  )
}
