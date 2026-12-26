import { formatAmount } from '@reimbear/core'
import { type MouseEvent, useId } from 'react'
import { Link } from 'react-router'
import { useCompany } from '../../../api/company.tsx'
import { VisuallyHidden } from '../../../components/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { writePercent } from '../../../i18n/percent.ts'
import { TextButton } from '../People/TextButton.tsx'
import { KINDS, type Notice, textsOf } from './kinds.tsx'
import styles from './NoticeList.module.css'
import { pageOf } from './pageOf.ts'
import { useWhen } from './useWhen.ts'

type NoticeListProps = {
  notices: readonly Notice[]
  isRead: (notice: Notice) => boolean
  /** The person opens the page of a notice, or says that they have read one that has no page. */
  onRead: (notice: Notice) => void
  /** The person goes to the page of a notice. */
  onLeave?: () => void
}

/** Notices, each on one line with the name of what it is about, and a link to it if there is a page for it. */
export function NoticeList({ notices, isRead, onRead, onLeave }: NoticeListProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { current } = useCompany()
  const when = useWhen()
  const list = useId()
  return (
    <ul className={styles.list}>
      {notices.map((notice) => {
        const { id, kind, data, createdAt } = notice
        const { icon: Icon } = KINDS[kind]
        const { title, about } = textsOf(notice)
        const { amount, currency } = data
        const values = {
          number: data.number ?? '',
          percent: data.percent === undefined ? '' : writePercent(Number(data.percent) * 100, locale),
          amount: amount === undefined || currency === undefined ? '' : formatAmount(Number(amount), currency, locale),
        }
        const page = pageOf(notice, current?.roles ?? [])
        const row = { className: styles.notice, 'data-unread': !isRead(notice) || undefined }
        const titleId = `${list}-${id}`
        const words = (
          <>
            <span className={styles.icon}>
              <Icon />
            </span>
            <span className={styles.what}>
              <span id={titleId} className={styles.title}>
                {!isRead(notice) && <VisuallyHidden>{t('notices.list.unread')}</VisuallyHidden>}{' '}
                {t(`notices.kinds.${title}`, values)}
              </span>{' '}
              {(notice.title || about) && (
                <span className={styles.second}>
                  {notice.title && (
                    <span className={styles.name} title={notice.title}>
                      {notice.title}
                    </span>
                  )}{' '}
                  {about && (
                    <span className={styles.about} title={t(`notices.kinds.${about}`)}>
                      {t(`notices.kinds.${about}`)}
                    </span>
                  )}
                </span>
              )}
            </span>{' '}
            {page === null && !isRead(notice) && (
              <TextButton
                className={styles.read}
                aria-describedby={titleId}
                onClick={(event: MouseEvent<HTMLElement>) => {
                  // The button goes away once the notice is read.
                  event.currentTarget.closest('li')?.focus()
                  onRead(notice)
                }}
              >
                {t('notices.list.read')}
              </TextButton>
            )}{' '}
            <time className={styles.when} dateTime={createdAt}>
              {when(createdAt)}
            </time>
          </>
        )
        if (page === null) {
          return (
            <li key={id} tabIndex={-1}>
              <div {...row}>{words}</div>
            </li>
          )
        }
        return (
          <li key={id}>
            <Link
              {...row}
              to={page}
              onClick={() => {
                onRead(notice)
                onLeave?.()
              }}
            >
              {words}
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
