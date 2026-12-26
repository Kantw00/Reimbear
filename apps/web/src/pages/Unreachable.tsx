import { useState } from 'react'
import { useErrorText } from '../api/errors.ts'
import { Button, EmptyState } from '../components/index.ts'
import { useTranslation } from '../i18n/index.ts'
import styles from './NotFound.module.css'

/** What takes the place of what the server did not give: why, and a button that asks it again. */
export function NoAnswer({ code, onRetry }: { code: string; onRetry: () => Promise<void> }) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const [trying, setTrying] = useState(false)

  async function retry() {
    setTrying(true)
    await onRetry()
    setTrying(false)
  }

  return (
    <>
      <title>{t('common.documentTitle', { page: t('unreachable.title') })}</title>
      <EmptyState
        illustration="offline"
        titleLevel={1}
        title={t('unreachable.title')}
        action={
          <Button loading={trying} onClick={() => void retry()}>
            {t('unreachable.action')}
          </Button>
        }
      >
        {errorText(code)}
      </EmptyState>
    </>
  )
}

/** What a person sees when the server does not answer, so that no page can be shown. */
export function Unreachable({ onRetry }: { onRetry: () => Promise<void> }) {
  return (
    <main className={styles.page}>
      <NoAnswer code="UNKNOWN" onRetry={onRetry} />
    </main>
  )
}
