import { can, type Permission } from '@reimbear/core'
import { type ReactNode, useEffect, useRef } from 'react'
import { useCompany } from '../../api/company.tsx'
import { useErrorText } from '../../api/errors.ts'
import { Alert, Button, Skeleton, VisuallyHidden } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import styles from './admin.module.css'
import type { Answer } from './useAnswer.ts'

type AdminPageProps = {
  title: string
  /** The name of the page in the tab of the browser, when it is not the title. */
  documentTitle?: string
  /** One sentence under the title. */
  intro?: string
  /** The main action of the page. */
  action?: ReactNode
  /** Reads the title to whoever came here from another part of the same page, whose controls are gone. */
  takesFocus?: boolean
  children?: ReactNode
}

/** A page after sign-in: its title, one sentence, its main action, then what it holds. */
export function AdminPage({
  title,
  documentTitle = title,
  intro,
  action,
  takesFocus = false,
  children,
}: AdminPageProps) {
  const { t } = useTranslation()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (takesFocus) heading.current?.focus()
  }, [takesFocus])
  return (
    <div className={styles.page}>
      <title>{t('common.documentTitle', { page: documentTitle })}</title>
      <div className={styles.heading}>
        <div className={styles.titles}>
          <h1 ref={heading} tabIndex={-1}>
            {title}
          </h1>
          {intro && <p>{intro}</p>}
        </div>
        {action}
      </div>
      {children}
    </div>
  )
}

export type Company = NonNullable<ReturnType<typeof useCompany>['current']>

type RestrictedProps = {
  /** What a person must be allowed to do to see the page. */
  needs: Permission
  title: string
  /** The page. It is there only while the person may see it, so it can ask the server as soon as it opens. */
  children: (company: Company) => ReactNode
}

/**
 * A page of the company for those who have a right. When the right or the company is lost, all that the page held goes
 * at once, an open dialog included, and the reason takes its place.
 */
export function Restricted({ needs, title, children }: RestrictedProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const { current } = useCompany()
  if (current === null) return <AdminPage title={title} intro={t('admin.home.noCompany')} />
  if (can(current.roles, needs)) return children(current)
  return (
    <AdminPage title={title}>
      <Alert kind="danger">{errorText('FORBIDDEN')}</Alert>
    </AdminPage>
  )
}

const WIDTHS = [13, 11, 14, 12]

/** What a page asked the server for: rows in its place while it is on its way, or why it did not come. */
export function Loaded<T>({ answer, children }: { answer: Answer<T>; children: (data: T) => ReactNode }) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const { data, code, reload } = answer
  if (data !== null) return children(data)
  if (code !== null) {
    return (
      <Alert kind="danger">
        <div className={styles.refusal}>
          <p>{errorText(code)}</p>
          {code !== 'FORBIDDEN' && (
            <Button variant="secondary" onClick={() => void reload()}>
              {t('admin.retry')}
            </Button>
          )}
        </div>
      </Alert>
    )
  }
  return (
    <div className={styles.loading}>
      <VisuallyHidden>{t('common.loading')}</VisuallyHidden>
      {WIDTHS.map((width) => (
        <div key={width} className={styles.loadingRow}>
          <Skeleton width={`${width}rem`} />
          <Skeleton width="6rem" />
          <Skeleton width="3rem" />
        </div>
      ))}
    </div>
  )
}

type SettingProps = { title: string; text?: string; children: ReactNode }

/** A part of a settings page: what it is about on one side, its controls on the other. */
export function Setting({ title, text, children }: SettingProps) {
  return (
    <div className={styles.setting}>
      <div className={styles.about}>
        <h2 className={styles.settingTitle}>{title}</h2>
        {text && <p>{text}</p>}
      </div>
      <div className={styles.controls}>{children}</div>
    </div>
  )
}
