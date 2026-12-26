import { Link } from 'react-router'
import { Alert } from '../../../components/index.ts'
import { SentBackBefore } from '../../../expenses/SentBack/SentBackBefore.tsx'
import { useTranslation } from '../../../i18n/index.ts'
import { reportPath } from './links.ts'
import styles from './Report.module.css'
import { sentBackBy, thingOf, type WholeReport } from './reportData.ts'
import type { ChangedAmounts } from './useReportActions.ts'
import { useWords } from './words.ts'

type NoticesProps = { report: WholeReport; isOwn: boolean; changed: ChangedAmounts }

/** What a person has to know before anything else on the page: why it came back, or what they are looking at. */
export function Notices({ report, isOwn, changed }: NoticesProps) {
  const { t } = useTranslation()
  const { dayOf, money, nameOf } = useWords()
  const back = sentBackBy(report)
  const { asSentInRound, reversesId, reversedBy, currency } = report
  const names = new Map(report.expenses.map((expense) => [expense.id, nameOf(expense)]))
  const sentAt = report.steps.findLast(({ action }) => action === 'submit')?.at

  return (
    <>
      {back && (
        <Alert
          // Only its owner has something to do about it. Whoever decided on it before is told.
          kind={asSentInRound === null ? 'danger' : 'info'}
          title={t(`reports.back.${back.action}.${thingOf(report)}`, { name: back.by?.name ?? t('reports.someone') })}
        >
          {back.reason && (
            <p className={styles.reason}>
              <q>{back.reason}</q>
            </p>
          )}
        </Alert>
      )}
      {!isOwn && <SentBackBefore report={report} dayOf={dayOf} />}
      {asSentInRound !== null && sentAt !== undefined && (
        <Alert title={t('reports.asSent.title', { day: dayOf(sentAt) })}>
          <p>{t('reports.asSent.text', { name: report.owner.name })}</p>
        </Alert>
      )}
      {reversedBy !== null && (
        <Alert title={t(`reports.reversed.title.${thingOf(report)}`, { day: dayOf(reversedBy.at) })}>
          {reversedBy.reason && (
            <p className={styles.reason}>
              <q>{reversedBy.reason}</q>
            </p>
          )}
          <p>{t('reports.reversed.text', { amount: money(report.total, currency) })}</p>
          {reversedBy.id !== null && <Link to={reportPath(reversedBy.id)}>{t('reports.reversed.link')}</Link>}
        </Alert>
      )}
      {reversesId !== null && (
        <Alert title={t('reports.reversal.title')}>
          <p>{t('reports.reversal.text', { amount: money(-report.total, currency) })}</p>
          {report.steps[0]?.reason && (
            <p className={styles.reason}>
              <q>{report.steps[0].reason}</q>
            </p>
          )}
          <Link to={reportPath(reversesId)}>{t('reports.reversal.link')}</Link>
        </Alert>
      )}
      {changed.length > 0 && (
        <Alert kind="warning" title={t('reports.changed.title')}>
          <p>{t('reports.changed.text')}</p>
          <ul className={styles.items}>
            {changed.map(({ expenseId, from, to }) => (
              <li key={expenseId}>
                {t(from === null ? 'reports.changed.first' : 'reports.changed.item', {
                  name: names.get(expenseId) ?? t('reports.unnamed'),
                  from: from === null ? '' : money(from, currency),
                  to: money(to, currency),
                })}
              </li>
            ))}
          </ul>
        </Alert>
      )}
    </>
  )
}
