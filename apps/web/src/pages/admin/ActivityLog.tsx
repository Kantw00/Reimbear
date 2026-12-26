import { useCallback, useState } from 'react'
import { api } from '../../api/client.ts'
import { Alert, EmptyState, Pagination, Table } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import { AdminPage, Loaded, Restricted } from './AdminPage.tsx'
import { ActionButton } from './actions.tsx'
import { useSentences } from './activity/sentences.ts'
import styles from './admin.module.css'
import type { AuditEvent } from './types.ts'
import { type Reply, useAnswer } from './useAnswer.ts'
import { useCompanyFormats } from './useFormats.ts'

/** The number of events on a page, which is also what the server gives at once. */
const PAGE = 50

type Place = { page: number; before?: number }
type EventPage = { page: number; events: AuditEvent[] }

async function loadPage({ page, before }: Place): Promise<Reply<EventPage>> {
  const query = { limit: PAGE, ...(before !== undefined && { before }) }
  const { data, error } = await api.GET('/api/audit-events', { params: { query } })
  return data ? { data: { page, events: data.events } } : { error }
}

/** The events of a company are numbered from 1 without a gap: the number of the newest one is how many there are. */
function totalOf(shown: EventPage | null): number {
  const [first] = shown?.events ?? []
  return shown && first ? first.seq + (shown.page - 1) * PAGE : 0
}

/** Who changed what in the company, and when. */
export function ActivityLog() {
  const { t } = useTranslation()
  return (
    <Restricted needs="audit.read" title={t('admin.activity.title')}>
      {({ name }) => <Log company={name} />}
    </Restricted>
  )
}

function Log({ company }: { company: string }) {
  const { t } = useTranslation()
  const [place, setPlace] = useState<Place>({ page: 1 })
  const answer = useAnswer(useCallback(() => loadPage(place), [place]))
  const [check, setCheck] = useState<{ ok: boolean; brokenAt?: number } | null>(null)
  const total = totalOf(answer.data)

  function open(page: number) {
    // The first page has no bound, so that coming back to it shows what happened meanwhile.
    setPlace(page === 1 ? { page } : { page, before: total - (page - 1) * PAGE + 1 })
  }

  return (
    <AdminPage
      title={t('admin.activity.title')}
      intro={t('admin.activity.intro', { company })}
      action={
        answer.data && (
          <ActionButton
            variant="secondary"
            send={() => api.GET('/api/audit-events/check')}
            onDone={(result) => setCheck(result ?? null)}
          >
            {t('admin.activity.check')}
          </ActionButton>
        )
      }
    >
      {check?.ok && <Alert kind="success">{t('admin.activity.whole')}</Alert>}
      {check && !check.ok && (
        <Alert kind="danger" title={t('admin.activity.broken.title')}>
          {t('admin.activity.broken.text', { entry: check.brokenAt, total: Math.max(total, check.brokenAt ?? 0) })}
        </Alert>
      )}
      <Loaded answer={answer}>
        {({ events }) =>
          events.length === 0 ? (
            <EmptyState title={t('admin.activity.empty.title')}>{t('admin.activity.empty.text')}</EmptyState>
          ) : (
            <>
              <EventTable events={events} />
              <Pagination page={place.page} pageCount={Math.ceil(total / PAGE)} onPageChange={open} />
            </>
          )
        }
      </Loaded>
    </AdminPage>
  )
}

const words = (text: string) => <span className={styles.words}>{text}</span>

function EventTable({ events }: { events: AuditEvent[] }) {
  const { t } = useTranslation()
  const formats = useCompanyFormats()
  const { actionOf, detailsOf } = useSentences()

  function personOf({ actorId, actorName, actorEmail }: AuditEvent) {
    // Without a person, the app itself did it.
    if (actorId === null) return words('Reimbear')
    if (actorName === null) return words(t('admin.activity.unknownPerson'))
    return (
      <span className={`${styles.words} ${styles.person}`}>
        <span>{actorName}</span>
        <span className={styles.address}>{actorEmail}</span>
      </span>
    )
  }

  function details(event: AuditEvent) {
    const text = detailsOf(event)
    return text !== '' && <span className={`${styles.words} ${styles.details}`}>{text}</span>
  }

  return (
    <Table
      caption={t('admin.activity.title')}
      hideCaption
      className={styles.lines}
      rows={events}
      rowKey={({ seq }) => String(seq)}
      columns={[
        { id: 'at', header: t('admin.activity.date'), cell: ({ occurredAt }) => formats.shortMoment(occurredAt) },
        { id: 'person', header: t('admin.activity.person'), cell: personOf },
        { id: 'action', header: t('admin.activity.action'), cell: (event) => words(actionOf(event)) },
        { id: 'details', header: t('admin.activity.details'), cell: (event) => details(event) || undefined },
      ]}
    />
  )
}
