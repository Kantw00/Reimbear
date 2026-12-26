import { useTranslation } from '../../i18n/index.ts'
import styles from './reading.module.css'
import { providerName, type ReadingStatus } from './readingRoutes.ts'

/** Beside the place for a receipt: that it is read, and what leaves for it. Nothing while receipts are not read. */
export function WhatIsSent({ status }: { status: ReadingStatus | null }) {
  const { t } = useTranslation()
  if (!status?.on) return null
  return (
    <p className={styles.sent}>
      {t('configure.reading.drop')} {t('configure.reading.sent', { provider: providerName(status.provider) })}
    </p>
  )
}
