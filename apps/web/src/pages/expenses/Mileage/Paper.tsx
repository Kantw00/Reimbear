import type { ReactNode } from 'react'
import { usePaper } from '../../../theme/paper.ts'
import styles from './Paper.module.css'

/** A strip of paper with a torn lower edge, on a quiet ground. Paper stays paper when the screen is dark. */
export function Paper({ children }: { children: ReactNode }) {
  const light = usePaper()
  return (
    <div className={styles.stage}>
      <div className={styles.shadow}>
        <div className={styles.paper} style={light}>
          {children}
        </div>
      </div>
    </div>
  )
}
