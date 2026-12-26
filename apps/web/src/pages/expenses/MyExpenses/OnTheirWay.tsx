import { useState } from 'react'
import { useErrorText } from '../../../api/errors.ts'
import { Button } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { expensesOf, paidIn } from './items.ts'
import { Line, Lines } from './Lines.tsx'
import type { Expense, ListedReport } from './load.ts'
import styles from './MyExpenses.module.css'
import { ShortTrack } from './ShortTrack.tsx'
import type { useOlder } from './useOlder.ts'
import { reportPath } from './useSending.ts'
import type { Words } from './useWords.ts'

/** How many are on show before the person asks for all. */
const FIRST = 10

type OnTheirWayProps = {
  /** In the order of the way, those that were reimbursed last. */
  reports: readonly ListedReport[]
  recent: readonly Expense[]
  words: Words
  all: boolean
  onAll: (all: boolean) => void
  older: ReturnType<typeof useOlder>
}

/** What somebody else has now, and what was paid. */
export function OnTheirWay({ reports, recent, words, all, onAll, older }: OnTheirWayProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const [isAsking, setAsking] = useState(false)
  const isWhole = all || reports.length <= FIRST
  // The list tells of an entry what it takes back, and not the other way round.
  const takenBack = new Set(reports.map(({ reversesId }) => reversesId))

  async function askOlder() {
    setAsking(true)
    onAll(true)
    await older.ask()
    setAsking(false)
  }

  return (
    <section className={styles.section} aria-labelledby="sent">
      <h2 id="sent" tabIndex={-1}>
        {t('expenses.home.way.title')}
      </h2>
      <Lines label={t('expenses.home.way.label')}>
        {(isWhole ? reports : reports.slice(0, FIRST)).map((report) => (
          <Sent key={report.id} report={report} isTakenBack={takenBack.has(report.id)} recent={recent} words={words} />
        ))}
      </Lines>
      {older.code !== null && <p role="alert">{errorText(older.code)}</p>}
      {(reports.length > FIRST || older.hasMore) && (
        <div className={styles.row}>
          {reports.length > FIRST && (
            <Button variant="secondary" className={styles.small} aria-expanded={all} onClick={() => onAll(!all)}>
              {all ? t('expenses.home.way.less') : t('expenses.home.way.all', { total: reports.length })}
            </Button>
          )}
          {isWhole && older.hasMore && (
            <Button variant="secondary" className={styles.small} loading={isAsking} onClick={() => void askOlder()}>
              {t('expenses.home.way.older')}
            </Button>
          )}
        </div>
      )}
    </section>
  )
}

type SentProps = {
  report: ListedReport
  /** Whether accounting took it back: nothing is paid for it. */
  isTakenBack: boolean
  recent: readonly Expense[]
  words: Words
}

function Sent({ report, isTakenBack, recent, words }: SentProps) {
  const { t } = useTranslation()
  const { id, title, single, state, total, currency, count, submittedAt, createdAt } = report
  const names = report.waitingFor ?? []
  const expenses = expensesOf(report, recent)
  const [expense] = expenses ?? []
  const day = words.dayAt(submittedAt ?? createdAt)
  const sentOn = submittedAt === null ? day : t('expenses.home.lines.sent', { day })

  function next(): string {
    if (isTakenBack) return t('expenses.home.way.takenBack')
    if (state === 'approved' || state === 'reviewed') return t('expenses.home.way.accounting')
    if (state === 'exported') return t('expenses.home.way.exported')
    if (state !== 'submitted') return ''
    if (names.length === 0) return t('expenses.home.way.nobody')
    return names.length > 2 ? t('expenses.home.way.hasOne') : t('expenses.home.way.has', { names: words.anyOf(names) })
  }

  return (
    <Line
      id={id}
      name={title}
      to={reportPath(id)}
      where={single ? (expense ? words.placeOf(expense) : sentOn) : words.span(expenses ?? [], sentOn, count)}
      state={
        // It takes something back: it was made by accounting, and has no way from draft to reimbursed.
        report.reversesId !== null ? (
          <strong>{t('expenses.home.way.deducts')}</strong>
        ) : (
          <span className={styles.way}>
            <ShortTrack state={state} />
            <span>
              <strong>{t(`expenses.parts.states.${state}`)}</strong> {next()}
            </span>
          </span>
        )
      }
      amount={total}
      currency={currency}
      paid={paidIn(expenses ?? [], currency)}
      isAllPaidSo={count === 1}
    />
  )
}
