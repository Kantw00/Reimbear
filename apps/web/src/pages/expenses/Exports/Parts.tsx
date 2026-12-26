import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router'
import { useErrorText } from '../../../api/errors.ts'
import { Alert, Button, Skeleton, Spinner, useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './page.module.css'

/** A page of accounting, under its name. */
export function AccountingPage({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div className={styles.page}>
      <title>{t('common.documentTitle', { page: title })}</title>
      <div className={styles.heading}>
        <h1>{title}</h1>
        <p className={styles.muted}>{intro}</p>
      </div>
      {children}
    </div>
  )
}

/** A named part of the page. */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={styles.section}>
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  )
}

/**
 * What became of the button that was just pressed. That button is often far below and gone by now, so this takes the
 * focus, and comes into sight with it.
 */
export function Result({ isNew = true, children }: { isNew?: boolean; children: ReactNode }) {
  const result = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (isNew) result.current?.focus()
  }, [isNew])
  return (
    <div ref={result} tabIndex={-1} className={styles.result}>
      {children}
    </div>
  )
}

type MessageLinkProps = { to: string; onClick?: (() => void) | undefined; children: ReactNode }

/** A link inside a message. */
export function MessageLink({ to, onClick, children }: MessageLinkProps) {
  return (
    <Link to={to} className={styles.inMessage} onClick={onClick}>
      {children}
    </Link>
  )
}

type Asked = { data: unknown; code: string | null; loading: boolean; reload: () => Promise<void> }

/** In place of a list that is not there: that it is coming, or why it did not and a button that asks again. */
export function NotYet({ code, loading, reload }: Asked) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  if (code === null) {
    return (
      <div>
        <Spinner />
        <Skeleton lines={4} />
      </div>
    )
  }
  return (
    <>
      <Alert kind="danger">{errorText(code)}</Alert>
      <div>
        <Button variant="secondary" loading={loading} onClick={() => void reload()}>
          {t('accounting.export.retry')}
        </Button>
      </div>
    </>
  )
}

type CurrentProps = {
  asked: Asked
  /** The part has nothing to show, and would say so. */
  isEmpty: boolean
  children: ReactNode
}

/**
 * A part of the page that was asked for. When it could not be asked again, what was there before stays under the
 * reason, and may be out of date: that there is nothing is then not said, because nobody knows.
 */
export function Current({ asked, isEmpty, children }: CurrentProps) {
  const isKnown = asked.code === null
  return (
    <>
      {(asked.data === null || !isKnown) && <NotYet {...asked} />}
      {asked.data !== null && (isKnown || !isEmpty) && children}
    </>
  )
}

/** Asks for the next page of a list. */
export function OlderButton({ ask, children }: { ask: () => Promise<string | null>; children: ReactNode }) {
  const errorText = useErrorText()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  async function askOlder() {
    setBusy(true)
    const code = await ask()
    setBusy(false)
    if (code !== null) toast.show({ kind: 'danger', message: errorText(code) })
  }
  return (
    <div>
      <Button variant="secondary" loading={busy} onClick={() => void askOlder()}>
        {children}
      </Button>
    </div>
  )
}
