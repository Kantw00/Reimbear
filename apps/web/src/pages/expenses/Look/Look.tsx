import { useEffect, useRef, useState } from 'react'
import { api } from '../../../api/client.ts'
import { useCompany } from '../../../api/company.tsx'
import { useApi } from '../../../api/useApi.ts'
import { Skeleton, VisuallyHidden } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { NoAnswer } from '../../Unreachable.tsx'
import styles from './Look.module.css'
import { LookEditor } from './LookEditor.tsx'
import { type FullLook, NO_LOOK } from './lookForm.ts'

/** The name, the images and the colours of the company. */
export function Look() {
  const { t } = useTranslation()
  const { current } = useCompany()
  const { data, code, reload } = useApi(() => api.GET('/api/look/draft'), [])
  /** What the server took since the page was opened, and how many times the look went back to that of Reimbear. */
  const [saved, setSaved] = useState<{ look: FullLook; resets: number } | null>(null)
  const resets = saved?.resets ?? 0
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    // The dialog and the button that opened it are gone, with the form they belonged to.
    if (resets > 0) heading.current?.focus()
  }, [resets])
  if (current === null) return null
  if (data === null && code !== null) return <NoAnswer code={code} onRetry={reload} />
  const look = saved?.look ?? data?.draft

  return (
    <div className={styles.page}>
      <title>{t('common.documentTitle', { page: t('shell.pages.look') })}</title>
      <div className={styles.heading}>
        <h1 ref={heading} tabIndex={-1}>
          {t('shell.pages.look')}
        </h1>
        <p>{t('configure.look.intro')}</p>
      </div>
      {look ? (
        <LookEditor
          // Another form: nothing of what was typed before the reset stays.
          key={resets}
          company={current}
          saved={look}
          onPublished={(published) => setSaved({ look: published, resets })}
          onReset={() => setSaved({ look: NO_LOOK, resets: resets + 1 })}
        />
      ) : (
        <Waiting />
      )}
    </div>
  )
}

function Waiting() {
  const { t } = useTranslation()
  return (
    <div className={styles.columns}>
      <div className={styles.form}>
        <div role="status">
          <VisuallyHidden>{t('common.loading')}</VisuallyHidden>
        </div>
        <Skeleton shape="block" height={76} />
        <Skeleton shape="block" height={124} />
        <Skeleton shape="block" width="60%" />
        <Skeleton shape="block" width="60%" />
      </div>
      <Skeleton shape="block" height={480} />
    </div>
  )
}
