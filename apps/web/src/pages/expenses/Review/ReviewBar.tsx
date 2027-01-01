import { useRef } from 'react'
import { Button } from '../../../components/index.ts'
import { useCoveredEdge } from '../../../components/useCoveredEdge.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './Review.module.css'
import { type Group, isCut, sum, vatOf } from './reviewData.ts'
import { COVERS } from './useRoom.ts'

type ReviewBarProps = {
  /** The reports that are ticked. */
  chosen: readonly Group[]
  /** How many of their expenses on this page are still to check. */
  toCheck: number
  money: (amount: number) => string
  isBusy: boolean
  isCompleting: boolean
  onSendBack: () => void
  onComplete: () => void
}

/**
 * What is chosen and what it comes to, with what can be done with it. It counts whole reports, also what other pages
 * hold of them, because that is what is reviewed or sent back. It stays at the lower edge of the screen.
 */
export function ReviewBar({ chosen, toCheck, money, isBusy, isCompleting, onSendBack, onComplete }: ReviewBarProps) {
  const { t } = useTranslation()
  const bar = useRef<HTMLDivElement>(null)
  useCoveredEdge('bar', bar)
  const isPart = chosen.some(isCut)
  const vat = money(vatOf(chosen.flatMap(({ expenses }) => expenses)))
  return (
    <div ref={bar} className={styles.bar} {...{ [COVERS]: '' }}>
      <output aria-label={t('accounting.review.selected')}>
        {chosen.length === 0 ? (
          t('accounting.review.noneSelected')
        ) : (
          <>
            <strong>
              {t('accounting.review.chosen', { count: sum(chosen.map(({ report }) => report.expenses)) })}
            </strong>{' '}
            {toCheck > 0 && (
              <span>
                {t(isPart ? 'accounting.review.stillToCheckHere' : 'accounting.review.stillToCheck', {
                  count: toCheck,
                })}
              </span>
            )}{' '}
            <span>{t(isPart ? 'accounting.review.vatHere' : 'accounting.review.vatTotal', { amount: vat })}</span>{' '}
            <span>
              {t('accounting.review.total')} <strong>{money(sum(chosen.map(({ report }) => report.amount)))}</strong>
            </span>
          </>
        )}
      </output>
      <div className={styles.barActions}>
        <Button
          variant="secondary"
          className={styles.barButton}
          disabled={chosen.length === 0 || isBusy}
          onClick={onSendBack}
        >
          {t('accounting.review.sendBack')}
        </Button>
        <Button className={styles.barButton} disabled={chosen.length === 0} loading={isCompleting} onClick={onComplete}>
          {t('accounting.review.complete')}
        </Button>
      </div>
    </div>
  )
}
