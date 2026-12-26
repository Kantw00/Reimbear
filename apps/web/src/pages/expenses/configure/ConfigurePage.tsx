import type { ReactNode, Ref } from 'react'
import { useErrorText } from '../../../api/errors.ts'
import { classNames } from '../../../components/classNames.ts'
import { Alert, Button, Skeleton, VisuallyHidden } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './configure.module.css'

/** What a page asked the API for, as `useApi` gives it. */
type Asked = { data: unknown; code: string | null; loading: boolean; reload: () => Promise<void> }

type ConfigurePageProps = {
  title: string
  /** One or two sentences under the title. */
  intro: ReactNode
  /** The main action of the page, beside the title. */
  action?: ReactNode
  /** What the page cannot be shown without. */
  asked: readonly Asked[]
  children: ReactNode
}

/** A page of the settings: its title, and then what it asked for, or what to do when that did not come. */
export function ConfigurePage({ title, intro, action, asked, children }: ConfigurePageProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const failed = asked.filter(({ code }) => code !== null)
  const code = failed[0]?.code ?? null
  const isReady = asked.every(({ data }) => data !== null)
  const isWaiting = !isReady && asked.some(({ data, loading }) => data === null && loading)
  return (
    <div className={styles.page}>
      <title>{t('common.documentTitle', { page: title })}</title>
      <div className={styles.head}>
        <div className={styles.words}>
          <h1>{title}</h1>
          <p>{intro}</p>
        </div>
        {isReady && action}
      </div>
      {code !== null && !isWaiting && (
        <Alert kind="danger">
          <p>{errorText(code)}</p>
          <TryAgain asked={failed} />
        </Alert>
      )}
      {isReady && children}
      {isWaiting && (
        <div role="status">
          <VisuallyHidden>{t('common.loading')}</VisuallyHidden>
          <Skeleton lines={6} height="2.25rem" />
        </div>
      )}
    </div>
  )
}

function TryAgain({ asked }: { asked: readonly Asked[] }) {
  const { t } = useTranslation()
  return (
    <Button
      variant="secondary"
      className={styles.small}
      loading={asked.some(({ loading }) => loading)}
      onClick={() => {
        for (const { reload } of asked) void reload()
      }}
    >
      {t('configure.parts.retry')}
    </Button>
  )
}

type SectionProps = {
  id: string
  title: string
  titleRef?: Ref<HTMLHeadingElement>
  /** For a list that the title of the page already names. */
  hideTitle?: boolean
  children: ReactNode
  /** A sentence or two under the title. */
  text?: ReactNode
  action?: ReactNode
}

/** A named part of a page of the settings. */
export function Section({ id, title, titleRef, hideTitle = false, text, action, children }: SectionProps) {
  return (
    <section className={styles.section} aria-labelledby={id}>
      <div className={styles.head}>
        <div className={styles.words}>
          {/* It takes the focus when the control that had it has left the page. */}
          <h2 ref={titleRef} id={id} tabIndex={-1} className={classNames(hideTitle && styles.hidden)}>
            {title}
          </h2>
          {text && <p>{text}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

/** Gives the focus to the title of a section, where the control that had it has just left the page. */
export const focusSection = (id: string) => document.getElementById(id)?.focus()
