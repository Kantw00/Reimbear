import { Link } from 'react-router'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { PhotoIcon } from '../../../icons/index.ts'
import styles from './FinishSetUp.module.css'

/** The first thing on the page of an administrator, until the company has its AI key. */
export function FinishSetUp() {
  const { t } = useTranslation()
  return (
    <section className={styles.setUp} aria-labelledby="set-up">
      <span className={styles.icon}>
        <PhotoIcon size={28} />
      </span>
      <div className={styles.words}>
        <h2 id="set-up">{t('expenses.home.setUp.title')}</h2>
        <p>{t('expenses.home.setUp.text')}</p>
      </div>
      <Link to={EXPENSE_PATHS.reading} className={styles.action}>
        {t('expenses.home.setUp.action')}
      </Link>
    </section>
  )
}
