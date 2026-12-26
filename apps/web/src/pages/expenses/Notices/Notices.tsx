import { useEffect, useId, useState } from 'react'
import { Link } from 'react-router'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { PATHS } from '../../../app/paths.ts'
import { Alert, Button, EmptyState, Skeleton, Spinner } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { PageHeading } from '../People/PageHeading.tsx'
import { TextButton } from '../People/TextButton.tsx'
import type { Notice } from './kinds.tsx'
import { NoticeList } from './NoticeList.tsx'
import styles from './Notices.module.css'
import { newsOf, tellNews, useNews } from './news.ts'
import { onNoticesRead, readNotices } from './reading.ts'
import { type Day, dayOf } from './useWhen.ts'

const DAYS: readonly Day[] = ['today', 'yesterday', 'earlier']

/** Everything that the person was told, from the latest. */
export function Notices() {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const { data, code, loading, reload } = useApi(() => api.GET('/api/notices'), [])
  useEffect(() => {
    if (data) tellNews(newsOf(data))
  }, [data])
  const news = useNews()
  const own = data && newsOf(data)
  // The bell asks every minute, and hears what is read in it: this page then shows the same.
  const isBehind = news !== null && own !== null && (news.unread !== own.unread || news.latest !== own.latest)
  // biome-ignore lint/correctness/useExhaustiveDependencies: each answer to the bell asks again, also after a failure
  useEffect(() => {
    if (isBehind) void reload()
  }, [isBehind, news, reload])
  return (
    <div className={styles.page}>
      <PageHeading title={t('notices.list.title')}>
        <Link to={`${PATHS.account}#notices`}>{t('notices.list.emails')}</Link>
      </PageHeading>
      {code !== null && (
        <Alert kind="danger">
          <p>{errorText(code)}</p>
          <Button variant="secondary" loading={loading} onClick={() => void reload()}>
            {t('notices.retry')}
          </Button>
        </Alert>
      )}
      {!data && code === null && (
        <>
          <Spinner />
          <Skeleton lines={6} height={24} />
        </>
      )}
      {data?.notices.length === 0 && (
        <EmptyState title={t('notices.list.empty')}>{t('notices.list.emptyText')}</EmptyState>
      )}
      {data && data.notices.length > 0 && <All first={data} />}
    </div>
  )
}

type Page = { notices: Notice[]; unread: number; next: string | null }
/** The notices that are on the page, and the way to the earlier ones. */
type Known = { first: Page; notices: Notice[]; next: string | null }

/** Puts a newer first page above what was there already, or starts again when they have nothing in common. */
function withFirst({ notices, next }: Pick<Known, 'notices' | 'next'>, first: Page): Known {
  const ids = new Set(first.notices.map(({ id }) => id))
  const hasGap = !notices.some(({ id }) => ids.has(id))
  if (hasGap || first.next === null) return { first, notices: first.notices, next: first.next }
  return { first, notices: [...first.notices, ...notices.filter(({ id }) => !ids.has(id))], next }
}

function All({ first }: { first: Page }) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const [known, setKnown] = useState<Known>({ first, notices: first.notices, next: first.next })
  if (known.first !== first) setKnown(withFirst(known, first))
  /** Those that were read since they arrived. */
  const [readIds, setReadIds] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState<'more' | 'read' | null>(null)
  const [code, setCode] = useState<string | null>(null)
  useEffect(() => onNoticesRead((which) => 'ids' in which && setReadIds((now) => new Set([...now, ...which.ids]))), [])

  const { notices, next } = known
  const unread = useNews()?.unread ?? first.unread
  const isRead = ({ id, readAt }: Notice) => unread === 0 || readAt !== null || readIds.has(id)

  async function showMore() {
    if (next === null) return
    setBusy('more')
    const { data, error } = await api.GET('/api/notices', { params: { query: { before: next } } })
    setBusy(null)
    setCode(error ? codeOf(error) : null)
    if (data) setKnown((now) => ({ ...now, notices: [...now.notices, ...data.notices], next: data.next }))
  }

  async function readAll() {
    setBusy('read')
    const refusal = await readNotices({ all: true })
    setBusy(null)
    setCode(refusal)
  }

  function read(notice: Notice) {
    if (!isRead(notice)) void readNotices({ ids: [notice.id] })
  }

  return (
    <div className={styles.all}>
      <div className={styles.bar}>
        <p role="status">
          {unread === 0 ? t('notices.list.allRead') : t('notices.list.countUnread', { count: unread })}
        </p>
        {unread > 0 && (
          <TextButton disabled={busy === 'read'} onClick={() => void readAll()}>
            {t('notices.list.readAll')}
          </TextButton>
        )}
      </div>
      {DAYS.map((day) => {
        const some = notices.filter(({ createdAt }) => dayOf(createdAt) === day)
        return some.length === 0 ? null : (
          <OneDay key={day} title={t(`notices.list.${day}`)}>
            <NoticeList notices={some} isRead={isRead} onRead={read} />
          </OneDay>
        )
      })}
      {code !== null && <Alert kind="danger">{errorText(code)}</Alert>}
      {next !== null && (
        <Button className={styles.more} variant="secondary" loading={busy === 'more'} onClick={() => void showMore()}>
          {t('notices.list.more')}
        </Button>
      )}
      <p className={styles.quiet}>{t('notices.list.kept')}</p>
    </div>
  )
}

function OneDay({ title, children }: { title: string; children: React.ReactNode }) {
  const id = useId()
  return (
    <section className={styles.day} aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  )
}
