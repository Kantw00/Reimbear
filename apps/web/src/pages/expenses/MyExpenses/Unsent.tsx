import { useState } from 'react'
import { Link } from 'react-router'
import { useErrorText } from '../../../api/errors.ts'
import { Alert, Button } from '../../../components/index.ts'
import { DeleteExpenses } from '../../../expenses/DeleteExpenses/DeleteExpenses.tsx'
import { Findings } from '../../../expenses/index.ts'
import { useFlagWithAmount } from '../../../expenses/policy/useFound.ts'
import { saidBefore } from '../../../expenses/saidBefore.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { useExplainFirst } from '../Report/useExplainFirst.tsx'
import { GroupDialog } from './GroupDialog.tsx'
import { type OwnExpense, type OwnReport, paidIn, ruleOf, stopsSending } from './items.ts'
import { Flag, Line, LineAction, Lines } from './Lines.tsx'
import type { Draft } from './load.ts'
import styles from './MyExpenses.module.css'
import { SelectionBar } from './SelectionBar.tsx'
import type { Deleting } from './useDeleting.ts'
import { expensePath, reportPath, type Sending } from './useSending.ts'
import { useTicks } from './useTicks.ts'
import { HELD, type Held, type Turn } from './useTurn.ts'
import type { Words } from './useWords.ts'

type UnsentProps = {
  /** Complete expenses in no report. */
  expenses: readonly OwnExpense[]
  reports: readonly OwnReport[]
  /** The reports that came back, which can take more expenses too. */
  returned: readonly Draft[]
  currency: string
  words: Words
  sending: Sending
  onDelete: Deleting
  turn: Turn
  onChanged: () => Promise<void>
}

/** What the person can send now: expenses on their own, and reports. Ticked expenses are sent, or put in a report. */
export function Unsent(props: UnsentProps) {
  const { expenses, reports, returned, currency, words, sending, onDelete, turn, onChanged } = props
  const { t } = useTranslation()
  const ticks = useTicks()
  const [asks, setAsks] = useState<'group' | 'delete' | null>(null)
  const chosen = expenses.filter(({ expense }) => ticks.has(expense.id))
  const { explainFirst, dialog } = useExplainFirst(t('expenses.home.actions.send'))

  function send(those: readonly OwnExpense[]) {
    // Nothing is asked of what cannot be sent.
    const leaving = those.map(({ expense }) => expense).filter((expense) => !stopsSending(expense))
    explainFirst(leaving, saidBefore(leaving), (said) => void sending.sendExpenses(those, said).then(ticks.untick))
  }

  return (
    <section className={styles.section} aria-labelledby="unsent">
      <div className={styles.head}>
        <h2 id="unsent" tabIndex={-1}>
          {t('expenses.home.unsent.title')}
        </h2>
        <p>{t('expenses.home.unsent.text')}</p>
      </div>
      {turn.heldIn('unsent').map((held) => (
        <Stays key={held.id} held={held} />
      ))}
      <Lines label={t('expenses.home.unsent.label')} ticks actions>
        {expenses.map((own) => (
          <Expense
            key={own.expense.id}
            own={own}
            currency={currency}
            words={words}
            isBusy={turn.isBusy}
            onSend={() => send([own])}
            ticked={ticks.has(own.expense.id)}
            onTick={(on) => ticks.tick(own.expense.id, on)}
          />
        ))}
        {reports.map((own) => (
          <Report
            key={own.report.id}
            own={own}
            currency={currency}
            words={words}
            isBusy={turn.isBusy}
            onSend={() =>
              explainFirst(
                own.report.expenses,
                saidBefore(own.report.expenses),
                (said) => void sending.sendReport(own.report, said),
              )
            }
          />
        ))}
      </Lines>
      {chosen.length > 0 && (
        <SelectionBar
          chosen={chosen}
          cannot={chosen.filter(({ expense }) => stopsSending(expense))}
          currency={currency}
          words={words}
        >
          <Button variant="secondary" className={styles.small} loading={turn.isBusy} onClick={() => send(chosen)}>
            {t('expenses.home.actions.send')}
          </Button>
          <Button variant="secondary" className={styles.small} onClick={() => setAsks('group')}>
            {t('expenses.home.selection.group')}
          </Button>
          <Button variant="secondary" className={styles.small} onClick={() => setAsks('delete')}>
            {t('expenses.delete.action')}
          </Button>
        </SelectionBar>
      )}
      {dialog}
      {asks === 'delete' && chosen.length > 0 && (
        <DeleteExpenses
          expenses={chosen.map((own) => ({ ...own.expense, name: words.name(own) }))}
          onClose={() => setAsks(null)}
          onDelete={async () => {
            await onDelete(
              'unsent',
              chosen.map((own) => ({ line: own.expense.id, own })),
              (answered) => {
                setAsks(null)
                ticks.untick(answered)
              },
            )
            return null
          }}
        />
      )}
      {asks === 'group' && chosen.length > 0 && (
        <GroupDialog
          chosen={chosen}
          currency={currency}
          drafts={[...reports.map(({ report }) => report), ...returned.filter(({ single }) => !single)]}
          returned={new Set(returned.map(({ id }) => id))}
          onClose={() => setAsks(null)}
          onDone={async (reportId) => {
            const arrive = turn.leaveFrom(
              'unsent',
              chosen.map(({ expense }) => expense.id),
            )
            await onChanged()
            setAsks(null)
            ticks.untick(chosen.map(({ expense }) => expense.id))
            arrive(reportId)
          }}
        />
      )}
    </section>
  )
}

/** What could not be sent or saved, with what to do about it. */
export function Stays({ held: { name, to, code, findings } }: { held: Held }) {
  const { t } = useTranslation()
  const errorText = useErrorText('oneExpense', 'readAgain')
  return (
    <div tabIndex={-1} {...{ [HELD]: true }}>
      <Alert kind="warning" title={t('expenses.home.unsent.stays', { name })}>
        <div className={styles.stays}>
          {findings.length > 0 ? <Findings findings={findings} /> : <p>{errorText(code)}</p>}
          <Link to={to}>{t('expenses.home.unsent.open', { name })}</Link>
        </div>
      </Alert>
    </div>
  )
}

type ExpenseProps = {
  own: OwnExpense
  currency: string
  words: Words
  isBusy: boolean
  onSend: () => void
  ticked: boolean
  onTick: (on: boolean) => void
}

function Expense({ own, currency, words, isBusy, onSend, ticked, onTick }: ExpenseProps) {
  const { t } = useTranslation()
  const { expense } = own
  const name = words.name(own)
  const rule = ruleOf(expense)
  const withAmount = useFlagWithAmount()
  return (
    <Line
      id={expense.id}
      name={name}
      to={expensePath(own)}
      ticked={ticked}
      onTick={onTick}
      where={words.placeOf(expense)}
      state={
        rule && (
          <Flag tone={rule.stops ? 'danger' : 'warning'}>
            {withAmount(t(`expenses.home.rules.${rule.kind}`), rule.finding, currency)}
          </Flag>
        )
      }
      amount={expense.companyAmount}
      currency={currency}
      paid={paidIn([expense], currency)}
      isAllPaidSo
      action={
        stopsSending(expense) ? (
          <LineAction of={name} to={expensePath(own)}>
            {t('expenses.home.actions.open')}
          </LineAction>
        ) : (
          <LineAction of={name} busy={isBusy} onClick={onSend}>
            {t('expenses.home.actions.send')}
          </LineAction>
        )
      }
    />
  )
}

type ReportProps = { own: OwnReport; currency: string; words: Words; isBusy: boolean; onSend: () => void }

function Report({ own, currency, words, isBusy, onSend }: ReportProps) {
  const { t } = useTranslation()
  const { report, beingRead, doubts } = own
  const isBeingRead = beingRead.length > 0
  const { id, title, expenses, total, createdAt } = report
  const isEmpty = expenses.length === 0
  const isStopped = expenses.some(stopsSending)
  /** What keeps it from being sent. While a receipt is being read, more may come. */
  const stop = isBeingRead
    ? t('expenses.home.waiting.reading')
    : isStopped
      ? t('expenses.home.unsent.missing')
      : doubts > 0
        ? t('expenses.home.waiting.confirm', { count: doubts })
        : null
  const created = t('expenses.home.lines.created', { day: words.dayAt(createdAt) })
  return (
    <Line
      id={id}
      name={title}
      to={reportPath(id)}
      where={isEmpty ? created : words.span(expenses, created, expenses.length)}
      state={
        stop !== null ? (
          <Flag tone={isBeingRead ? 'warning' : 'danger'}>{stop}</Flag>
        ) : (
          t(`expenses.home.unsent.${isEmpty ? 'empty' : 'ready'}`)
        )
      }
      amount={total}
      currency={currency}
      paid={paidIn(expenses, currency)}
      isAllPaidSo={expenses.length === 1}
      action={
        isEmpty || stop !== null ? (
          <LineAction of={title} to={reportPath(id)}>
            {t('expenses.home.actions.open')}
          </LineAction>
        ) : (
          <LineAction of={title} busy={isBusy} onClick={onSend}>
            {t('expenses.home.actions.send')}
          </LineAction>
        )
      }
    />
  )
}
