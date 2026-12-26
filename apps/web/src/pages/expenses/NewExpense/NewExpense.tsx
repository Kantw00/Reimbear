import { useState } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { api } from '../../../api/client.ts'
import { useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { Alert, Button, Skeleton, Spinner } from '../../../components/index.ts'
import { type Reader, useReader } from '../../../expenses/reading/useReader.ts'
import { useTranslation } from '../../../i18n/index.ts'
import type { Expense } from './form.ts'
import styles from './NewExpense.module.css'
import { Outcome } from './Outcome.tsx'
import { OwnExpense } from './OwnExpense.tsx'
import { type ReportOfExpense, readReport } from './reportRoutes.ts'
import { Start } from './Start.tsx'
import { type FormLists, useFormLists } from './useFormLists.ts'

/** An expense that was started on this page. The server hears of it once there is something to save. */
type Begun = { id: string; file: File | null; at: string; proposed: string | null }

/** An expense, new or not finished yet, with its receipt. */
export function NewExpense() {
  const { t } = useTranslation()
  const { id } = useParams()
  const { key } = useLocation()
  const navigate = useNavigate()
  const lists = useFormLists()
  const reader = useReader()
  /** The report that the person came from. Only a draft of theirs is listed, and any other id is ignored. */
  const proposed = useSearchParams()[0].get('report')
  const title = lists.reports.find((report) => report.id === proposed)?.title
  const [begun, setBegun] = useState<Begun | null>(null)
  // The address gets the id with the first save, and the page goes on. A press on "New expense" starts afresh.
  const own = begun !== null && (id === undefined ? begun.at === key : begun.id === id) ? begun : null

  // One that was begun here stays new, also once it is saved and has an address.
  const heading = t(id !== undefined && own === null ? 'reports.actions.edit' : 'shell.pages.newExpense')

  function page() {
    if (lists.lists === null) {
      return lists.code === null ? <Loading /> : <Failed code={lists.code} onRetry={lists.reload} />
    }
    if (own) {
      return (
        <OwnExpense
          key={own.id}
          id={own.id}
          file={own.file}
          stored={null}
          report={null}
          proposed={own.proposed}
          formLists={lists}
          lists={lists.lists}
          reader={reader}
          onCreated={() => void navigate(EXPENSE_PATHS.expense.replace(':id', own.id), { replace: true })}
          onReload={() => setBegun(null)}
        />
      )
    }
    if (id !== undefined) return <Stored key={id} id={id} formLists={lists} lists={lists.lists} reader={reader} />
    return (
      <>
        {title !== undefined && <p className={styles.intro}>{t('expenses.form.report.goesInto', { title })}</p>}
        <Start
          key={key}
          formLists={lists}
          reader={reader}
          currency={lists.lists.companyCurrency}
          onBegin={(file) => setBegun({ id: crypto.randomUUID(), file, at: key, proposed })}
        />
      </>
    )
  }

  return (
    <div className={styles.page}>
      <title>{t('common.documentTitle', { page: heading })}</title>
      <h1>{heading}</h1>
      {page()}
    </div>
  )
}

type StoredProps = { id: string; formLists: FormLists; lists: NonNullable<FormLists['lists']>; reader: Reader }
type Found = { expense: Expense; report: ReportOfExpense | null }

async function readStored(id: string): Promise<{ data?: Found; error?: unknown }> {
  const { data: expense, error } = await api.GET('/api/expenses/{id}', { params: { path: { id } } })
  if (!expense) return { error }
  if (expense.reportId === null) return { data: { expense, report: null } }
  const { data: report, error: refused } = await readReport(expense.reportId)
  return report ? { data: { expense, report } } : { error: refused }
}

/** An expense that the server has: to go on with, or to see where it is once it was sent. */
function Stored({ id, formLists, lists, reader }: StoredProps) {
  const { data, code, reload } = useApi(() => readStored(id), [id])
  const [turn, setTurn] = useState(0)
  if (data === null) return code === null ? <Loading /> : <Failed code={code} onRetry={reload} />
  const { expense, report } = data
  if (report && report.state !== 'draft') {
    return (
      <Outcome
        kind="sent"
        expense={expense}
        companyCurrency={lists.companyCurrency}
        reportId={report.id}
        report={report}
      />
    )
  }
  return (
    <OwnExpense
      key={turn}
      id={id}
      stored={expense}
      report={report}
      formLists={formLists}
      lists={lists}
      reader={reader}
      onReload={() => void reload().then(() => setTurn((count) => count + 1))}
    />
  )
}

function Loading() {
  return (
    <div className={styles.loading}>
      <Spinner />
      <Skeleton shape="block" height={52} />
      <Skeleton shape="block" height={52} />
      <Skeleton shape="block" height={52} />
    </div>
  )
}

function Failed({ code, onRetry }: { code: string; onRetry: () => Promise<void> }) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const [isTrying, setTrying] = useState(false)
  return (
    <Alert kind="danger">
      <p>{errorText(code)}</p>
      <Button
        variant="secondary"
        loading={isTrying}
        onClick={async () => {
          setTrying(true)
          await onRetry()
          setTrying(false)
        }}
      >
        {t('expenses.form.save.retry')}
      </Button>
    </Alert>
  )
}
