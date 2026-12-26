import { useEffect, useRef } from 'react'
import { Link } from 'react-router'
import { useApi } from '../../../api/useApi.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { Amount, ReportState } from '../../../expenses/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import type { Expense } from './form.ts'
import styles from './Outcome.module.css'
import { type ReportOfExpense, readReport } from './reportRoutes.ts'

type OutcomeProps = {
  /** `sent`: it is with whoever approves. `added`: it waits in a report that is not sent yet. */
  kind: 'sent' | 'added'
  expense: Expense
  companyCurrency: string
  reportId: string
  /** What is known of the report already. */
  report?: ReportOfExpense
}

/** Where the expense went. It is no longer in the hands of its owner here, so nothing on this page sends it again. */
export function Outcome({ kind, expense, companyCurrency, reportId, report }: OutcomeProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { data: found } = useApi(() => (report ? Promise.resolve({ data: report }) : readReport(reportId)), [reportId])
  const data = report ?? found
  const heading = useRef<HTMLHeadingElement>(null)
  // The button that was pressed is gone.
  useEffect(() => heading.current?.focus(), [])

  const names = data?.waitingFor ?? []
  const text = () => {
    if (kind === 'added') return data ? t('expenses.form.outcome.addedTo', { report: data.title }) : null
    if (data && data.state !== 'submitted') return t('expenses.form.outcome.onItsWay')
    return names.length > 0
      ? t('expenses.form.outcome.sentTo', {
          names: new Intl.ListFormat(locale, { type: 'disjunction' }).format(names),
        })
      : t('expenses.form.outcome.sent')
  }
  return (
    <section className={styles.outcome} aria-labelledby="outcome">
      <h2 id="outcome" ref={heading} tabIndex={-1}>
        {t(kind === 'sent' ? 'expenses.form.outcome.sentTitle' : 'expenses.form.outcome.addedTitle')}
      </h2>
      <p className={styles.what}>
        <span>{expense.merchantLatin ?? expense.merchant}</span>
        <Amount
          amount={expense.amount}
          currency={expense.currency}
          companyAmount={expense.companyAmount}
          companyCurrency={companyCurrency}
        />
        {data && <ReportState state={data.state} />}
      </p>
      <p>{text()}</p>
      <ul className={styles.ways}>
        <li>
          <Link to={EXPENSE_PATHS.report.replace(':id', reportId)}>
            {t(kind === 'sent' ? 'expenses.form.outcome.see' : 'expenses.form.outcome.seeReport')}
          </Link>
        </li>
        <li>
          <Link to={EXPENSE_PATHS.newExpense}>{t('expenses.form.outcome.another')}</Link>
        </li>
        <li>
          <Link to={EXPENSE_PATHS.home}>{t('shell.pages.home')}</Link>
        </li>
      </ul>
    </section>
  )
}
