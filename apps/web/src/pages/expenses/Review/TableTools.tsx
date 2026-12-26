import { VisuallyHidden } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { ChevronLeftIcon, ChevronRightIcon } from '../../../icons/index.ts'
import styles from './Review.module.css'

type TableToolsProps = {
  /** All that the filter of the page finds, and what is left to check of the lines that are here. */
  all: number
  toCheck: number
  /** Whether other pages hold lines too. */
  isPart: boolean
  onlyToCheck: boolean
  onOnlyToCheck: (only: boolean) => void
  editable: boolean
}

/** Above the table: which lines it shows, and its keys. */
export function TableTools({ all, toCheck, isPart, onlyToCheck, onOnlyToCheck, editable }: TableToolsProps) {
  const { t } = useTranslation()
  return (
    <div className={styles.tools}>
      <fieldset className={styles.filter}>
        <legend>
          <VisuallyHidden>{t('accounting.review.linesShown')}</VisuallyHidden>
        </legend>
        <button type="button" aria-pressed={!onlyToCheck} onClick={() => onOnlyToCheck(false)}>
          {t('accounting.review.all', { count: all })}
        </button>
        <button type="button" aria-pressed={onlyToCheck} onClick={() => onOnlyToCheck(true)}>
          {t(isPart ? 'accounting.review.toCheckHere' : 'accounting.review.toCheck', { count: toCheck })}
        </button>
      </fieldset>
      <Keys editable={editable} />
    </div>
  )
}

/** The keys of the table, for whoever has a keyboard. */
function Keys({ editable }: { editable: boolean }) {
  const { t } = useTranslation()
  return (
    <p className={styles.keys}>
      <kbd>←</kbd>
      <kbd>↑</kbd>
      <kbd>↓</kbd>
      <kbd>→</kbd> {t('accounting.review.keys.move')}{' '}
      {editable && (
        <>
          <kbd>{t('accounting.review.keys.space')}</kbd> {t('accounting.review.keys.select')} <kbd>Enter</kbd>{' '}
          {t('accounting.review.keys.edit')} <kbd>Esc</kbd> {t('accounting.review.keys.leave')}{' '}
        </>
      )}
      <kbd>O</kbd> {t('accounting.review.keys.open')} <kbd>C</kbd> {t('accounting.review.keys.check')}
      {editable && (
        <>
          {' '}
          <kbd>Ctrl</kbd>
          <kbd>Enter</kbd> {t('accounting.review.keys.complete')}
        </>
      )}
    </p>
  )
}

type PagesProps = {
  number: number
  count: number
  /** Null where there is no such page, or while one is on its way. */
  back: (() => void) | null
  forward: (() => void) | null
}

/** The way through the pages. The server gives one page after the other, so there are no numbers to press. */
export function Pages({ number, count, back, forward }: PagesProps) {
  const { t } = useTranslation()
  if (count === 1) return null
  return (
    <nav aria-label={t('pagination.label')} className={styles.pages}>
      <button type="button" disabled={back === null} onClick={() => back?.()}>
        <ChevronLeftIcon />
        <VisuallyHidden>{t('pagination.previous')}</VisuallyHidden>
      </button>
      <span>{t('pagination.status', { page: number, total: count })}</span>
      <button type="button" disabled={forward === null} onClick={() => forward?.()}>
        <ChevronRightIcon />
        <VisuallyHidden>{t('pagination.next')}</VisuallyHidden>
      </button>
    </nav>
  )
}
