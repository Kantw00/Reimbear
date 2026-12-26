import { Link } from 'react-router'
import { useTranslation } from '../i18n/index.ts'
import styles from './NotFound.module.css'

/** What a person sees at an address that has no page. */
export function NotFound() {
  const { t } = useTranslation()
  return (
    <main className={styles.page}>
      <title>{t('common.documentTitle', { page: t('notFound.title') })}</title>
      <h1>{t('notFound.title')}</h1>
      <p>{t('notFound.text')}</p>
      <Link to="/" className={styles.link}>
        {t('notFound.action')}
      </Link>
    </main>
  )
}
