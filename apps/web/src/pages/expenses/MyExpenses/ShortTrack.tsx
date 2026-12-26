import type { ReportState } from '@reimbear/core'
import styles from './ShortTrack.module.css'

const WAY = ['draft', 'submitted', 'approved', 'reviewed', 'exported', 'reimbursed'] as const satisfies ReportState[]

/** The way from draft to reimbursed in the size of a line: short strokes, filled up to the state named beside them. */
export function ShortTrack({ state }: { state: ReportState }) {
  const reached = WAY.indexOf(state)
  return (
    <span className={styles.short} aria-hidden="true">
      {WAY.map((step, index) => (
        <span key={step} data-reached={index <= reached || undefined} />
      ))}
    </span>
  )
}
