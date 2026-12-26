import { useId } from 'react'
import { api } from '../../../api/client.ts'
import { useSession } from '../../../api/session.tsx'
import { Table, useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { Loaded } from '../AdminPage.tsx'
import { ActionButton } from '../actions.tsx'
import styles from '../admin.module.css'
import type { OwnSession } from '../types.ts'
import type { Answer } from '../useAnswer.ts'
import { useFormats } from '../useFormats.ts'

/** Where the person is signed in, with a way to end each session, or all of them. */
export function Sessions({ answer }: { answer: Answer<{ sessions: OwnSession[] }> }) {
  const { t } = useTranslation()
  const { refresh } = useSession()
  const title = useId()
  return (
    <section className={styles.section} aria-labelledby={title}>
      <h2 id={title} className={styles.sectionTitle}>
        {t('admin.account.sessions.title')}
      </h2>
      <Loaded answer={answer}>{({ sessions }) => <SessionTable sessions={sessions} onChange={answer.reload} />}</Loaded>
      <div className={styles.buttons}>
        <ActionButton
          variant="secondary"
          send={() => api.POST('/api/session/sign-out-everywhere')}
          // This session is over too: the guard leads to the sign-in page.
          onDone={refresh}
        >
          {t('admin.account.sessions.everywhere')}
        </ActionButton>
      </div>
    </section>
  )
}

function SessionTable({ sessions, onChange }: { sessions: OwnSession[]; onChange: () => unknown }) {
  const { t } = useTranslation()
  const toast = useToast()
  const formats = useFormats()

  function actions({ id, current, createdAt }: OwnSession) {
    if (current) return <span className={styles.muted}>{t('admin.account.sessions.current')}</span>
    return (
      <span className={styles.rowActions}>
        <ActionButton
          variant="quiet"
          className={styles.rowAction}
          aria-label={t('admin.account.sessions.endOf', { date: formats.moment(createdAt) })}
          send={() => api.DELETE('/api/account/sessions/{id}', { params: { path: { id } } })}
          onDone={() => {
            toast.show({ kind: 'success', message: t('admin.account.sessions.ended') })
            onChange()
          }}
        >
          {t('admin.account.sessions.end')}
        </ActionButton>
      </span>
    )
  }

  return (
    <Table
      caption={t('admin.account.sessions.title')}
      hideCaption
      className={styles.lines}
      rows={sessions}
      rowKey={({ id }) => id}
      columns={[
        {
          id: 'method',
          header: t('admin.account.sessions.method'),
          cell: ({ method }) => t(`admin.account.sessions.methods.${method}`),
        },
        {
          id: 'since',
          header: t('admin.account.sessions.since'),
          cell: ({ createdAt }) => formats.shortMoment(createdAt),
        },
        {
          id: 'lastUsed',
          header: t('admin.account.sessions.lastUsed'),
          cell: ({ current, lastSeenAt }) =>
            current ? t('admin.account.sessions.now') : formats.shortMoment(lastSeenAt),
        },
        { id: 'actions', header: t('admin.actions'), align: 'end', cell: actions },
      ]}
    />
  )
}
