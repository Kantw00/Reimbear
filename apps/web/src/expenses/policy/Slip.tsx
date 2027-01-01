import type { ReactNode } from 'react'
import { usePaper } from '../../theme/paper.ts'
import type { AmountAnswer } from './answer.ts'
import styles from './Slip.module.css'

type SlipProps = {
  /** What a screen reader calls it. */
  label: string
  /** The ground says how serious it is. The words on the paper say it too. */
  level: AmountAnswer['level']
  title: ReactNode
  /** The level of the title, below that of what it stands in. */
  heading: 'h2' | 'h3'
  /** For whoever approves, whose title is longer. */
  exact?: boolean
  /** It has just come out, because something was typed. */
  isNew?: boolean
  /** What leads to the title. */
  figures: ReactNode
  /** What stands below the perforation, if anything does: the reason, or whom to ask. */
  children?: ReactNode
}

/** A slip of paper: what was found and how it comes about, and under a perforation what its reader does with it. */
export function Slip({ label, level, title, heading: Title, exact, isNew, figures, children }: SlipProps) {
  const paper = usePaper()
  return (
    <section aria-label={label} className={styles.ground} data-level={level} data-new={isNew || undefined}>
      <div className={styles.paper} style={paper} data-whole={!children || undefined}>
        <div className={styles.figures}>
          <Title data-exact={exact || undefined}>{title}</Title>
          {figures}
        </div>
        {children && <div className={styles.below}>{children}</div>}
      </div>
    </section>
  )
}
