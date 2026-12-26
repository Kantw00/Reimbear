import { formatAmount } from '@reimbear/core'
import { type ReactNode, useEffect, useRef } from 'react'
import { generatePath, Link } from 'react-router'
import { api } from '../../../api/client.ts'
import { useApi } from '../../../api/useApi.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { Button } from '../../../components/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { ApproveIcon } from '../../../icons/index.ts'
import styles from './Outcome.module.css'

export const reportPath = (id: string) => generatePath(EXPENSE_PATHS.report, { id })

type OutcomeProps = { title: string; children: ReactNode; to: string; link: string; onAnother?: () => void }

/** What takes the place of the form once the trip has left it, with where it went. It cannot be sent again from here. */
function Outcome({ title, children, to, link, onAnother }: OutcomeProps) {
  const { t } = useTranslation()
  const heading = useRef<HTMLHeadingElement>(null)
  // The button that was pressed is gone: a screen reader goes on from here.
  useEffect(() => heading.current?.focus(), [])
  return (
    <section className={styles.outcome}>
      <h2 ref={heading} tabIndex={-1}>
        <ApproveIcon />
        {title}
      </h2>
      <p>{children}</p>
      <div className={styles.next}>
        <Link to={to}>{link}</Link>
        {onAnother && (
          <Button variant="secondary" onClick={onAnother}>
            {t('expenses.mileage.actions.another')}
          </Button>
        )}
      </div>
    </section>
  )
}

type SentProps = {
  /** What stands for the expense until it is paid. */
  reportId: string
  way: string
  onAnother: () => void
}

/** The expense was sent on its own. Nobody calls it a report. */
export function Sent({ reportId, way, onAnother }: SentProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { data } = useApi(() => api.GET('/api/reports/{id}', { params: { path: { id: reportId } } }), [reportId])
  // Any one of them can decide.
  const names = new Intl.ListFormat(locale, { type: 'disjunction' }).format(data?.waitingFor ?? [])
  // The amount was fixed when the expense was sent: what was saved before can be another one.
  const what = data ? `${way}, ${formatAmount(data.total, data.currency, locale)}` : way
  return (
    <Outcome
      title={t('expenses.mileage.sent.title')}
      to={reportPath(reportId)}
      link={t('expenses.mileage.sent.see')}
      onAnother={onAnother}
    >
      <strong>{what}</strong>
      <span>{names ? t('expenses.mileage.sent.who', { names }) : t('expenses.mileage.sent.someone')}</span>
    </Outcome>
  )
}

/** The expense waits in a draft, which is sent as a whole. */
export function Added({ id, title, onAnother }: { id: string; title: string; onAnother: () => void }) {
  const { t } = useTranslation()
  return (
    <Outcome
      title={t('expenses.mileage.added.title')}
      to={reportPath(id)}
      link={t('expenses.mileage.added.see')}
      onAnother={onAnother}
    >
      {t('expenses.mileage.added.text', { title })}
    </Outcome>
  )
}

/** The page of a trip that was sent before. */
export function Locked({ reportId }: { reportId: string }) {
  const { t } = useTranslation()
  return (
    <Outcome title={t('expenses.mileage.locked.title')} to={reportPath(reportId)} link={t('expenses.mileage.sent.see')}>
      {t('expenses.mileage.locked.text')}
    </Outcome>
  )
}
