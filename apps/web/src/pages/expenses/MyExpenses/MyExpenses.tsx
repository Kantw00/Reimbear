import { type AnyCountry, can } from '@reimbear/core'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { useCompany } from '../../../api/company.tsx'
import { useErrorText } from '../../../api/errors.ts'
import { useApi, usePolling } from '../../../api/useApi.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { Alert, Button, EmptyState, Skeleton, Spinner, VisuallyHidden } from '../../../components/index.ts'
import { useListOf } from '../../../expenses/lastList.ts'
import { PolicyLink } from '../../../expenses/PolicyLink.tsx'
import { useTranslation } from '../../../i18n/index.ts'
import { NoAnswer } from '../../Unreachable.tsx'
import { FinishSetUp } from './FinishSetUp.tsx'
import { type Item, isBeingRead, isRunning, type Sorted, sortOut } from './items.ts'
import { type Home, loadHome, readReceipt } from './load.ts'
import styles from './MyExpenses.module.css'
import { OnTheirWay } from './OnTheirWay.tsx'
import { Owed } from './Owed.tsx'
import { Stays, Unsent } from './Unsent.tsx'
import { useDeleting } from './useDeleting.ts'
import { useGone } from './useGone.ts'
import { useOlder } from './useOlder.ts'
import { useSaving } from './useSaving.ts'
import { useSending } from './useSending.ts'
import { useTurn } from './useTurn.ts'
import { useWords, type Words } from './useWords.ts'
import { Waiting } from './Waiting.tsx'

/** How often a receipt that is being read is asked for. */
const ASK_AGAIN = 5000

/** The first page after sign-in: what waits for the person, what they are owed, and what they sent. */
export function MyExpenses() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { current } = useCompany()
  const { data, code, reload } = useApi(loadHome, [])
  const title = t('shell.pages.home')
  const sorted = useMemo(() => data && sortOut(data), [data])
  const heading = useRef<HTMLHeadingElement>(null)
  useListOf(sorted && linesOf(sorted), heading)

  // The button that asks again leaves with its message, at the top of the page. Reading goes on from there.
  const isAskedAgain = useRef(false)
  useEffect(() => {
    if (data === null || !isAskedAgain.current) return
    isAskedAgain.current = false
    if (document.activeElement === document.body) heading.current?.focus()
  }, [data])
  const askAgain = () => {
    isAskedAgain.current = true
    void reload()
  }

  const isFirstVisit =
    data !== null && [data.loose, data.drafts, data.underWay, data.paid.reports].every((list) => list.length === 0)
  // The last expense was deleted: the lists are gone, and with them what had the focus.
  const hadSome = useRef(false)
  useEffect(() => {
    if (isFirstVisit && hadSome.current && document.activeElement === document.body) heading.current?.focus()
    hadSome.current = !isFirstVisit && data !== null
  }, [isFirstVisit, data])

  if (data === null && code !== null) return <NoAnswer code={code} onRetry={reload} />
  const add = <Button onClick={() => navigate(EXPENSE_PATHS.newExpense)}>{t('expenses.home.add')}</Button>
  return (
    <div className={styles.page}>
      <title>{t('common.documentTitle', { page: title })}</title>
      <div className={styles.heading}>
        <h1 ref={heading} tabIndex={-1}>
          {title}
        </h1>
        {!isFirstVisit && add}
      </div>
      {data?.hasPolicy && <PolicyLink />}
      {data && can(current?.roles ?? [], 'settings.manage') && (
        <FinishSetUp country={data.country as AnyCountry | null} isKeyMissing={data.isKeyMissing} />
      )}
      {data === null || sorted === null ? (
        <Loading />
      ) : isFirstVisit ? (
        <EmptyState title={t('expenses.home.first.title')} action={add}>
          {t('expenses.home.first.text')}
        </EmptyState>
      ) : (
        <Expenses home={data} sorted={sorted} code={code} reload={reload} onAskAgain={askAgain} />
      )}
    </div>
  )
}

function Loading() {
  return (
    <div className={styles.section}>
      <Spinner />
      <Skeleton shape="block" height="12rem" />
      <Skeleton shape="block" height="16rem" />
    </div>
  )
}

/** The ids of the lines of the page that wait for the person, in its order. */
const linesOf = ({ waiting, ready, reports }: Sorted) => [
  ...waiting.map(lineOf),
  ...ready.map(({ expense }) => expense.id),
  ...reports.map(({ report }) => report.id),
]
const lineOf = (item: Item) => (item.kind === 'returned' ? item.report.id : item.own.expense.id)

type ExpensesProps = {
  home: Home
  sorted: Sorted
  /** Why the page could not be loaded again. */
  code: string | null
  reload: () => Promise<void>
  onAskAgain: () => void
}

function Expenses({ home, sorted, code, reload, onAskAgain }: ExpensesProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const [all, setAll] = useState(false)
  const words = useWords(home.categories, home.receipts)
  const turn = useTurn(home)
  const gone = useGone(home)
  const sending = useSending(reload, words, turn, gone)
  const remove = useDeleting(reload, words, turn, gone)
  const save = useSaving(reload, words, turn)
  const older = useOlder(home)
  const read = useReadings(sorted, words, reload)

  const { currency } = home.owed
  const onTheirWay = [...home.underWay, ...older.reports]

  const waiting = sorted.waiting.filter((item) => !gone.isGone(lineOf(item)))
  const ready = sorted.ready.filter(({ expense }) => !gone.isGone(expense.id))
  const reports = sorted.reports.filter(({ report }) => !gone.isGone(report.id))
  const returned = sorted.waiting.flatMap((item) => (item.kind === 'returned' ? [item.report] : []))
  return (
    <>
      {code !== null && (
        <Alert kind="warning" title={t('expenses.home.stale')}>
          <p>{errorText(code)}</p>
          <Button variant="secondary" className={styles.small} onClick={onAskAgain}>
            {t('expenses.home.again')}
          </Button>
        </Alert>
      )}
      <VisuallyHidden>
        <span role="status">
          {read.length > 0 && t('expenses.home.waiting.wasRead', { count: read.length, names: words.allOf(read) })}
        </span>
      </VisuallyHidden>
      {waiting.length > 0 ? (
        <Waiting
          items={waiting}
          currency={currency}
          words={words}
          turn={turn}
          onSave={(chosen) => void save(chosen)}
          onDelete={remove}
        />
      ) : (
        turn.heldIn('waiting').map((held) => <Stays key={held.id} held={held} />)
      )}
      <Owed {...home} />
      {ready.length > 0 || reports.length > 0 ? (
        <Unsent
          expenses={ready}
          reports={reports}
          returned={returned}
          currency={currency}
          words={words}
          sending={sending}
          onDelete={remove}
          turn={turn}
          onChanged={reload}
        />
      ) : (
        turn.heldIn('unsent').map((held) => <Stays key={held.id} held={held} />)
      )}
      {onTheirWay.length > 0 && (
        <OnTheirWay reports={onTheirWay} recent={home.recent} words={words} all={all} onAll={setAll} older={older} />
      )}
    </>
  )
}

/**
 * Watches the receipts that are being read, and loads the page again when some are done. Gives the names that they have
 * then, of all that were done in the same moment.
 */
function useReadings({ waiting, ready, reports }: Sorted, words: Words, reload: () => Promise<void>): string[] {
  const running = [
    ...waiting.flatMap((item) =>
      item.kind === 'unfinished' && isRunning(item.own) ? (item.own.expense.receiptId ?? []) : [],
    ),
    ...reports.flatMap(({ beingRead }) => beingRead),
  ]
  const [read, setRead] = useState<readonly string[]>([])
  usePolling(
    async () => {
      const done: string[] = []
      let hasNews = false
      for (const id of running) {
        const { data } = await readReceipt(id)
        if (!data || isBeingRead(data, true)) continue
        hasNews = true
        if (data.reading?.state === 'done') done.push(id)
      }
      if (!hasNews) return
      setRead(done)
      await reload()
    },
    running.length > 0 ? ASK_AGAIN : null,
  )
  const all = [
    ...waiting.flatMap((item) => (item.kind === 'unfinished' ? [item.own] : [])),
    ...ready,
    ...reports.flatMap(({ expenses }) => expenses),
  ]
  // Until the page is loaded again, it does not know what was read.
  return all
    .filter((own) => own.expense.receiptId !== null && read.includes(own.expense.receiptId) && !isRunning(own))
    .map(words.name)
}
