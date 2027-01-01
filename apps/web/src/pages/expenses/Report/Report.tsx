import { type ReactNode, useCallback, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { api } from '../../../api/client.ts'
import { useErrorText } from '../../../api/errors.ts'
import { useSession } from '../../../api/session.tsx'
import { useApi } from '../../../api/useApi.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { Alert, Button, EmptyState, Skeleton, VisuallyHidden } from '../../../components/index.ts'
import { Findings } from '../../../expenses/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { Conversation, SingleConversation } from './Comments.tsx'
import { ExpenseFacts, type Names } from './ExpenseFacts.tsx'
import { ExpenseList } from './ExpenseList.tsx'
import { NextStep } from './NextStep.tsx'
import { Notices } from './Notices.tsx'
import { Receipt } from './Receipt.tsx'
import styles from './Report.module.css'
import { ReportTrack } from './ReportTrack.tsx'
import type { WholeReport } from './reportData.ts'
import { useReportActions } from './useReportActions.ts'
import { useWords } from './words.ts'

const signOf = (expenseId: string) => `comments-of-${expenseId}`

/** A report, or an expense that was sent on its own, from draft to reimbursed. */
export function Report() {
  const { id = '' } = useParams()
  /** The last answer, for whoever has to know what it says before the page is drawn again. */
  const latest = useRef<WholeReport | null>(null)
  const { data, code, reload } = useApi(async () => {
    const answer = await api.GET('/api/reports/{id}', { params: { path: { id } } })
    latest.current = answer.data ?? null
    return answer
  }, [id])
  const read = useCallback(async () => {
    await reload()
    return latest.current
  }, [reload])
  const names = useNames()
  // What was opened or written about one report is not about the next.
  if (data) return <OneReport key={id} report={data} names={names} code={code} read={read} />
  if (code !== null) return <NoReport code={code} onRetry={() => void reload()} />
  return <Loading />
}

/** The names of what the company calls its categories and projects. Without them, the page still says the rest. */
function useNames(): Names {
  const { data: categories } = useApi(() => api.GET('/api/categories'), [])
  const { data: projects } = useApi(() => api.GET('/api/projects'), [])
  return useMemo(
    () => new Map([...(categories?.categories ?? []), ...(projects?.projects ?? [])].map(({ id, name }) => [id, name])),
    [categories, projects],
  )
}

type OneReportProps = {
  report: WholeReport
  names: Names
  /** Why the report could not be asked for again. What is on the page may then be out of date. */
  code: string | null
  /** Asks for it again, and gives what the server says, or null when it does not answer. */
  read: () => Promise<WholeReport | null>
}

/** Where it is on its way, what it holds, what can be done now, and what is said about it. */
function OneReport({ report, names, code, read }: OneReportProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const { nameOf, period } = useWords()
  const { user } = useSession()
  const navigate = useNavigate()
  const actions = useReportActions(report, read)
  /** The expense whose comments are open under its line. */
  const [talking, setTalking] = useState<string | null>(null)
  const [expense] = report.expenses
  const isOwn = user?.id === report.owner.userId
  const reload = async () => void (await read())
  const canWrite = report.actions.includes('comment')

  // An expense goes by what it is now. The title of its report is that of the day when it was sent.
  const title = report.single && expense ? nameOf(expense) : report.title
  const about = [
    report.owner.name,
    period(report.expenses.map(({ spentOn }) => spentOn)),
    report.single
      ? t(report.state === 'draft' ? 'reports.alone' : 'reports.sentAlone')
      : t('reports.number', { number: report.number }),
  ]

  // It came back, and its owner put it in a report: nothing is left to do or to read here.
  if (report.single && !expense) {
    return (
      <Shell title={title}>
        <EmptyState
          titleLevel={1}
          title={t('reports.moved.title')}
          action={<Button onClick={() => void navigate(EXPENSE_PATHS.home)}>{t('reports.gone.action')}</Button>}
        >
          {t('reports.moved.text')}
        </EmptyState>
      </Shell>
    )
  }

  function goTo(expenseId: string) {
    setTalking(expenseId)
    document.getElementById(signOf(expenseId))?.focus()
  }

  return (
    <div className={styles.page}>
      <title>{t('common.documentTitle', { page: title })}</title>
      <div className={styles.titles}>
        <h1>{title}</h1>
        <p>{about.filter((part) => part !== null).join(', ')}</p>
      </div>
      {code !== null && (
        <Alert kind="danger">
          <p>{errorText(code)}</p>
          <Button variant="quiet" onClick={() => void reload()}>
            {t('reports.retry')}
          </Button>
        </Alert>
      )}
      <ReportTrack report={report} />
      <Notices report={report} isOwn={isOwn} changed={actions.changed} />
      <div className={styles.columns}>
        {report.single && expense ? (
          <section className={styles.alone} aria-label={t('reports.facts.label')}>
            <Findings findings={expense.findings} />
            <Receipt expense={expense} />
            <ExpenseFacts expense={expense} names={names} currency={report.currency} isOwn={isOwn} />
          </section>
        ) : (
          <ExpenseList
            report={report}
            isOwn={isOwn}
            names={names}
            actions={actions}
            canWrite={canWrite}
            talking={talking}
            onTalk={setTalking}
            signOf={signOf}
            onSent={reload}
          />
        )}
        <aside className={styles.side} aria-label={t('reports.side')}>
          <NextStep report={report} isOwn={isOwn} actions={actions} />
          {report.single ? (
            <SingleConversation report={report} canWrite={canWrite} onSent={reload} />
          ) : (
            <Conversation report={report} canWrite={canWrite} onSent={reload} onGo={goTo} />
          )}
        </aside>
      </div>
    </div>
  )
}

/** The page has a title before it knows whose: neither "report" nor "expense" is sure yet. */
function Shell({ title, children }: { title: string; children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div className={styles.page}>
      <title>{t('common.documentTitle', { page: title })}</title>
      {children}
    </div>
  )
}

function Loading() {
  const { t } = useTranslation()
  return (
    <Shell title={t('common.loading')}>
      <h1>
        <VisuallyHidden>{t('common.loading')}</VisuallyHidden>
        <Skeleton width="16rem" />
      </h1>
      <Skeleton shape="block" height={64} />
      <div className={styles.columns}>
        <Skeleton shape="block" height={280} />
        <Skeleton shape="block" height={200} />
      </div>
    </Shell>
  )
}

function NoReport({ code, onRetry }: { code: string; onRetry: () => void }) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const navigate = useNavigate()
  const isGone = code === 'NOT_FOUND'
  const title = t('reports.gone.title')
  return (
    <Shell title={title}>
      <EmptyState
        illustration={isGone ? 'empty' : 'error'}
        titleLevel={1}
        title={title}
        action={
          isGone ? (
            <Button onClick={() => void navigate(EXPENSE_PATHS.home)}>{t('reports.gone.action')}</Button>
          ) : (
            <Button onClick={onRetry}>{t('reports.retry')}</Button>
          )
        }
      >
        {errorText(code)}
      </EmptyState>
    </Shell>
  )
}
