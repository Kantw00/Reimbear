import { Skeleton, VisuallyHidden } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './Approvals.module.css'

/** Stands for a list until it is there. */
export function LinesOnTheirWay() {
  const { t } = useTranslation()
  return (
    <div className={styles.onTheirWay}>
      <p role="status">
        <VisuallyHidden>{t('common.loading')}</VisuallyHidden>
      </p>
      {['first', 'second', 'third', 'fourth'].map((line) => (
        <Skeleton key={line} shape="block" height="2.875rem" />
      ))}
    </div>
  )
}
