import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { api } from '../../api/client.ts'
import { useCompany } from '../../api/company.tsx'
import { useErrorText } from '../../api/errors.ts'
import { useApi, usePolling } from '../../api/useApi.ts'
import { VisuallyHidden } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import { Icon } from '../../icons/Icon.tsx'
import { NoticeList } from '../../pages/expenses/Notices/NoticeList.tsx'
import { newsOf, tellNews, useNews } from '../../pages/expenses/Notices/news.ts'
import { onNoticesRead, readNotices } from '../../pages/expenses/Notices/reading.ts'
import { EXPENSE_PATHS } from '../expense-paths.ts'
import styles from './Bell.module.css'

/** How many notices the bell shows, and how often it asks for news, in milliseconds. */
const LATEST = 5
const EVERY = 60_000

/** The bell in the banner, which says how many notices are unread and opens the latest ones. */
export function Bell() {
  const { current } = useCompany()
  return current && <OpenBell key={current.id} />
}

function OpenBell() {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const { data, code, reload } = useApi(() => api.GET('/api/notices', { params: { query: { limit: LATEST } } }), [])
  usePolling(reload, EVERY)
  useEffect(() => onNoticesRead(() => void reload()), [reload])
  useEffect(() => {
    if (data) tellNews(newsOf(data))
  }, [data])
  // Of another person or company, there is no news yet.
  useEffect(() => () => tellNews(null), [])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    // A press anywhere else closes the panel.
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [open])

  const unread = useNews()?.unread ?? 0
  return (
    <div ref={root}>
      <button ref={button} type="button" className={styles.button} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon>
          <path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 21h4" />
        </Icon>
        <VisuallyHidden>
          {unread === 0 ? t('notices.bell.none') : t('notices.bell.button', { count: unread })}
        </VisuallyHidden>
        {unread > 0 && (
          <span className={styles.count} aria-hidden="true">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {open && (
        <section className={styles.panel} aria-label={t('notices.bell.latest')}>
          <h2>{t('notices.list.title')}</h2>
          {!data && code !== null && <p>{errorText(code)}</p>}
          {data?.notices.length === 0 && <p>{t('notices.list.empty')}</p>}
          {data && data.notices.length > 0 && (
            <NoticeList
              notices={data.notices}
              isRead={({ readAt }) => readAt !== null}
              onRead={({ id, readAt }) => {
                if (readAt === null) void readNotices({ ids: [id] })
              }}
              onLeave={() => setOpen(false)}
            />
          )}
          <Link to={EXPENSE_PATHS.notices} className={styles.more} onClick={() => setOpen(false)}>
            {t('notices.bell.all')}
          </Link>
        </section>
      )}
    </div>
  )
}
