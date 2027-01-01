import type { ReactNode } from 'react'
import { BookIcon } from '../../icons/index.ts'
import styles from './Slip.module.css'

/** What the policy says in passing, under the sign that it has in the menu. */
export function PolicyNote({ children }: { children: ReactNode }) {
  return (
    <p className={styles.quiet}>
      <BookIcon size={18} />
      <span>{children}</span>
    </p>
  )
}
