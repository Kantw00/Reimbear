import { Link } from 'react-router'
import { EXPENSE_PATHS } from '../app/expense-paths.ts'
import { useTranslation } from '../i18n/index.ts'
import styles from './PolicyLink.module.css'

/** One quiet line that leads to the expense policy, for the pages where somebody thinks of spending. */
export function PolicyLink() {
  const { t } = useTranslation()
  return (
    <p className={styles.line}>
      <Link to={EXPENSE_PATHS.policy}>{t('policy.link')}</Link>
    </p>
  )
}
