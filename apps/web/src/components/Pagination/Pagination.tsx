import { useTranslation } from '../../i18n/index.ts'
import { ChevronLeftIcon, ChevronRightIcon } from '../../icons/index.ts'
import { classNames } from '../classNames.ts'
import { VisuallyHidden } from '../VisuallyHidden/VisuallyHidden.tsx'
import styles from './Pagination.module.css'

/**
 * The page numbers to offer, with `null` where pages are left out. Up to seven pages are all shown. Beyond that
 * there are always seven places: the first page, the last, and the pages around the current one.
 */
export function pagesToShow(page: number, pageCount: number): (number | null)[] {
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index)
  if (pageCount <= 7) return range(1, pageCount)
  if (page <= 4) return [...range(1, 5), null, pageCount]
  if (page >= pageCount - 3) return [1, null, ...range(pageCount - 4, pageCount)]
  return [1, null, page - 1, page, page + 1, null, pageCount]
}

type PaginationProps = {
  /** The current page, from 1. */
  page: number
  pageCount: number
  onPageChange: (page: number) => void
  /** What the pages divide, when a screen has more than one list. Without it, the navigation is named "Pages". */
  label?: string
  className?: string | undefined
}

/**
 * The way through a list that is split into pages. Where there is little room, the numbers give way to
 * "Page 3 of 12" between the two arrows. A list that fits on one page shows nothing.
 */
export function Pagination({ page, pageCount, onPageChange, label, className }: PaginationProps) {
  const { t } = useTranslation()
  if (pageCount <= 1) return null
  const pages = pagesToShow(page, pageCount)

  /** At an end the arrow stays a button, as `disabled` would take the focus from whoever just pressed it. */
  function step(to: number) {
    if (to < 1 || to > pageCount) return { 'aria-disabled': true }
    return { onClick: () => onPageChange(to) }
  }

  return (
    <nav aria-label={label ?? t('pagination.label')} className={classNames(styles.wrap, className)}>
      <ul className={styles.pages}>
        <li>
          <button type="button" className={styles.page} {...step(page - 1)}>
            <ChevronLeftIcon />
            <VisuallyHidden>{t('pagination.previous')}</VisuallyHidden>
          </button>
        </li>
        {pages.map((number, index) =>
          number === null ? (
            // A gap is the second or the sixth of seven places, so its place names it.
            // biome-ignore lint/suspicious/noArrayIndexKey: the places of a pagination do not move
            <li key={`gap-${index}`} className={classNames(styles.number, styles.gap)} aria-hidden="true">
              …
            </li>
          ) : (
            <li key={number} className={styles.number}>
              <button
                type="button"
                className={styles.page}
                aria-label={t('pagination.page', { page: number })}
                aria-current={number === page ? 'page' : undefined}
                onClick={() => onPageChange(number)}
              >
                {number}
              </button>
            </li>
          ),
        )}
        <li className={styles.status}>{t('pagination.status', { page, total: pageCount })}</li>
        <li>
          <button type="button" className={styles.page} {...step(page + 1)}>
            <ChevronRightIcon />
            <VisuallyHidden>{t('pagination.next')}</VisuallyHidden>
          </button>
        </li>
      </ul>
    </nav>
  )
}
