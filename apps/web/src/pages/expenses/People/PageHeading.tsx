import type { ReactNode } from 'react'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './PageHeading.module.css'

type PageHeadingProps = {
  title: string
  /** One or two sentences under the title. */
  children?: ReactNode
  /** The main action of the page, beside the title. */
  action?: ReactNode
}

/** The title of a page, which names the browser tab too. */
export function PageHeading({ title, children, action }: PageHeadingProps) {
  const { t } = useTranslation()
  return (
    <div className={styles.heading}>
      <title>{t('common.documentTitle', { page: title })}</title>
      <div className={styles.titles}>
        <h1>{title}</h1>
        {children && <p>{children}</p>}
      </div>
      {action && <div className={styles.action}>{action}</div>}
    </div>
  )
}
