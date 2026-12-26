import type { ReportState } from '@reimbear/core'
import { VisuallyHidden } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { ApproveIcon } from '../../../icons/index.ts'
import styles from './ReportTrack.module.css'
import { currentSteps, reachedAt, sentBackBy, thingOf, type WholeReport, wayOf } from './reportData.ts'
import { useWords } from './words.ts'

/** Where a report, or an expense sent on its own, is on its way from draft to reimbursed. */
export function ReportTrack({ report }: { report: WholeReport }) {
  const { t } = useTranslation()
  const { dayOf, people } = useWords()
  const way = wayOf(report)
  const isReversal = report.reversesId !== null
  const at = way.indexOf(report.state)
  const reached = reachedAt(report)

  function labelOf(state: ReportState): string {
    // What was paid before accounting took it back was paid. Otherwise nobody gets money for either entry.
    if (state === 'reimbursed') {
      if (report.reversesId !== null) return t('reports.track.deducted')
      if (report.reversedBy !== null && report.state !== 'reimbursed') return t('reports.track.settled')
    }
    return t(`expenses.parts.states.${state}`)
  }

  function noteOf(state: ReportState, index: number): string | null {
    if (index === at + 1 && report.waitingFor.length > 0) {
      return t('reports.track.next', { names: people(report.waitingFor) })
    }
    const moment = reached[state]
    if (moment === undefined || index > at) return null
    const day = dayOf(moment)
    if (state !== 'draft' || at > 0) return day
    if (sentBackBy(report)) return t('reports.track.sentBack', { day })
    return currentSteps(report)[0]?.action === 'withdraw' ? t('reports.track.withdrawn', { day }) : day
  }

  return (
    <div className={styles.wrap}>
      <ol className={styles.track} aria-label={t(`reports.track.${isReversal ? 'reversal' : thingOf(report)}`)}>
        {way.map((state, index) => {
          const isDone = index < at
          const note = noteOf(state, index)
          return (
            <li
              key={state}
              className={styles.step}
              data-done={isDone || undefined}
              aria-current={index === at ? 'step' : undefined}
            >
              <span className={styles.node}>{isDone && <ApproveIcon size={14} />}</span>
              <span className={styles.label}>
                {labelOf(state)}
                {isDone && <VisuallyHidden>, {t('reports.track.done')}</VisuallyHidden>}
              </span>
              {note !== null && <span className={styles.note}>{note}</span>}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
