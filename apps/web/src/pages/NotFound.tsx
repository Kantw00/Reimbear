import { Link } from 'react-router'
import { EmptyState } from '../components/EmptyState/EmptyState.tsx'
import { useTranslation } from '../i18n/index.ts'
import styles from './NotFound.module.css'

/** What a person sees at an address that has no page. */
export function NotFound() {
  const { t } = useTranslation()
  return (
    <main className={styles.page}>
      <title>{t('common.documentTitle', { page: t('notFound.title') })}</title>
      <EmptyState
        titleLevel={1}
        title={t('notFound.title')}
        action={
          <Link to="/" className={styles.link}>
            {t('notFound.action')}
          </Link>
        }
      >
        {t('notFound.text')}
      </EmptyState>
    </main>
  )
}
