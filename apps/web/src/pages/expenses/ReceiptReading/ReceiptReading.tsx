import { can } from '@reimbear/core'
import { useState } from 'react'
import { useCompany } from '../../../api/company.tsx'
import { useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { Alert, Button, Skeleton } from '../../../components/index.ts'
import { providerName, readStatus, saveKey, testKey } from '../../../expenses/reading/readingRoutes.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { KeySection } from '../configure/key/KeySection.tsx'
import { Budget } from './Budget.tsx'
import { Facts } from './Facts.tsx'
import { Journey } from './Journey.tsx'
import { Limits } from './Limits.tsx'
import styles from './ReceiptReading.module.css'
import { Use } from './Use.tsx'

const REQUESTS = { save: saveKey, test: testKey, untested: 'PROVIDER_DOWN' }

/**
 * The AI key of the company: what it does, what leaves the server for it, what it costs, and its limits. Whoever does
 * not manage the settings reads it.
 */
export function ReceiptReading() {
  const { t } = useTranslation()
  const canManage = can(useCompany().current?.roles ?? [], 'settings.manage')
  const { data: status, code, reload } = useApi(readStatus, [])
  const title = t('shell.pages.reading')

  function content() {
    if (status === null) return code === null ? <Loading /> : <Failed code={code} onRetry={reload} />
    const provider = providerName(status.provider)
    const isOwn = status.keyOf !== 'installation'
    const state = status.state ?? 'off'
    const intro = isOwn ? (state === 'off' ? 'off' : 'on') : 'installation'
    return (
      <>
        <p className={styles.intro}>{t(`configure.reading.intro.${intro}`, { provider })}</p>
        <div className={styles.columns}>
          <div className={styles.column}>
            {isOwn && (
              <KeySection
                id="reading-key"
                area="reading"
                state={state}
                keyEnd={status.keyEnd}
                provider={provider}
                requests={REQUESTS}
                leaves={
                  <>
                    <p>{t('configure.reading.sent', { provider })}</p>
                    <p>{t('configure.reading.journey.stays')}</p>
                  </>
                }
                onChanged={reload}
                readOnly={canManage ? undefined : t('configure.reading.key.administrators')}
              />
            )}
            <Facts provider={provider} isOwn={isOwn} hasKey={state !== 'off'} />
          </div>
          <Journey provider={provider} state={status.on ? 'on' : !isOwn ? 'nothing' : state} />
        </div>
        {canManage && isOwn ? (
          <Budget status={status} provider={provider} onSaved={reload} />
        ) : (
          <Limits status={status} provider={provider} isOwn={isOwn} />
        )}
        <Use months={status.months ?? []} provider={provider} isOwn={isOwn} />
      </>
    )
  }

  return (
    <div className={styles.page}>
      <title>{t('common.documentTitle', { page: title })}</title>
      <h1>{title}</h1>
      {content()}
    </div>
  )
}

function Loading() {
  return (
    <div className={styles.loading}>
      <Skeleton shape="block" height={52} />
      <Skeleton shape="block" height={200} />
    </div>
  )
}

function Failed({ code, onRetry }: { code: string; onRetry: () => Promise<void> }) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const [isTrying, setTrying] = useState(false)
  return (
    <Alert kind="danger">
      <p>{errorText(code)}</p>
      <Button
        variant="secondary"
        loading={isTrying}
        onClick={async () => {
          setTrying(true)
          await onRetry()
          setTrying(false)
        }}
      >
        {t('configure.reading.retry')}
      </Button>
    </Alert>
  )
}
