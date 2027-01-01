import { useState } from 'react'
import { Button } from '../../../components/index.ts'
import { DeleteExpenses } from '../../../expenses/DeleteExpenses/DeleteExpenses.tsx'
import { useTranslation } from '../../../i18n/index.ts'
import type { ContentRead } from './contentRead.ts'
import { type Item, type OwnExpense, paidIn } from './items.ts'
import { Flag, Line, LineAction, Lines } from './Lines.tsx'
import type { Expense } from './load.ts'
import styles from './MyExpenses.module.css'
import { SelectionBar } from './SelectionBar.tsx'
import { Stays } from './Unsent.tsx'
import type { Deleting, InLine } from './useDeleting.ts'
import type { SureExpense } from './useSaving.ts'
import { expensePath, reportPath } from './useSending.ts'
import { useTicks } from './useTicks.ts'
import type { Turn } from './useTurn.ts'
import type { Words } from './useWords.ts'

/** How many items are on show before the person asks for all. */
const FIRST = 5

type WaitingProps = {
  items: readonly Item[]
  currency: string
  words: Words
  turn: Turn
  onSave: (chosen: readonly SureExpense[]) => void
  onDelete: Deleting
}

/** The expense of an item, which can be deleted, or null for a report. */
function inLine(item: Item): InLine | null {
  if (item.kind === 'unfinished') return { line: item.own.expense.id, own: item.own }
  const { id, single, expenses } = item.report
  const [expense] = expenses
  return single && expense ? { line: id, own: { expense, reportId: id, reading: { state: 'none' } } } : null
}

/** What only the person can do: what came back comes first, then the receipts of now, then what is not complete. */
export function Waiting({ items, currency, words, turn, onSave, onDelete }: WaitingProps) {
  const { t } = useTranslation()
  const [all, setAll] = useState(false)
  const ticks = useTicks()
  const [isDeleting, setDeleting] = useState(false)
  const shown = all ? items : items.slice(0, FIRST)
  // Nobody deletes a line that is not on show.
  const chosen = shown.flatMap((item) => inLine(item) ?? []).filter(({ own }) => ticks.has(own.expense.id))
  const boxOf = (item: Item) => {
    const id = inLine(item)?.own.expense.id
    return id === undefined ? {} : { ticked: ticks.has(id), onTick: (on: boolean) => ticks.tick(id, on) }
  }
  const sure = items.flatMap((item) =>
    item.kind === 'unfinished' && item.read !== null ? [{ own: item.own, read: item.read }] : [],
  )
  return (
    <section className={styles.section} aria-labelledby="waiting">
      <h2 id="waiting">{t('expenses.home.waiting.title')}</h2>
      {turn.heldIn('waiting').map((held) => (
        <Stays key={held.id} held={held} />
      ))}
      <Lines label={t('expenses.home.waiting.label')} ticks actions>
        {shown.map((item) =>
          item.kind === 'returned' ? (
            <Returned key={item.report.id} item={item} currency={currency} words={words} box={boxOf(item)} />
          ) : (
            <Unfinished
              key={item.own.expense.id}
              item={item}
              currency={currency}
              words={words}
              isBusy={turn.isBusy}
              onSave={onSave}
              box={boxOf(item)}
            />
          ),
        )}
      </Lines>
      {(items.length > FIRST || sure.length > 1) && (
        <div className={styles.row}>
          {items.length > FIRST && (
            <Button variant="secondary" className={styles.small} aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? t('expenses.home.waiting.less') : t('expenses.home.waiting.all', { total: items.length })}
            </Button>
          )}
          {sure.length > 1 && (
            <p>
              {t('expenses.home.waiting.sureOnes', { count: sure.length })}{' '}
              <button
                type="button"
                className={styles.link}
                aria-disabled={turn.isBusy || undefined}
                onClick={() => onSave(sure)}
              >
                {t('expenses.home.waiting.saveAll', { total: sure.length })}
              </button>
            </p>
          )}
        </div>
      )}
      {chosen.length > 0 && (
        <SelectionBar chosen={chosen.map(({ own }) => own)} currency={currency} words={words}>
          <Button variant="secondary" className={styles.small} onClick={() => setDeleting(true)}>
            {t('expenses.delete.action')}
          </Button>
        </SelectionBar>
      )}
      {isDeleting && chosen.length > 0 && (
        <DeleteExpenses
          expenses={chosen.map(({ own }) => ({ ...own.expense, name: words.name(own) }))}
          onClose={() => setDeleting(false)}
          onDelete={async () => {
            await onDelete('waiting', chosen, (answered) => {
              setDeleting(false)
              ticks.untick(answered)
            })
            return null
          }}
        />
      )}
    </section>
  )
}

/** The box of a line that can be ticked. */
type Box = { ticked?: boolean; onTick?: (on: boolean) => void }
type ReturnedProps = { item: Extract<Item, { kind: 'returned' }>; currency: string; words: Words; box: Box }

/** The words of whoever returned it are cut at the end of the line, and stand whole on the page of the item. */
function Returned({ item: { report, isRefused, reason }, currency, words, box }: ReturnedProps) {
  const { t } = useTranslation()
  const { id, title, single, expenses, total, createdAt } = report
  const [expense] = expenses
  const paid = paidIn(expenses, currency)
  return (
    <Line
      {...box}
      id={id}
      name={title}
      to={reportPath(id)}
      where={single && expense ? words.placeOf(expense) : words.span(expenses, words.dayAt(createdAt), expenses.length)}
      state={
        <>
          <Flag>{t(`expenses.home.waiting.${isRefused ? 'refused' : 'sentBack'}`)}</Flag>{' '}
          {reason !== null && t('expenses.home.waiting.quoted', { reason })}
        </>
      }
      amount={total}
      currency={currency}
      paid={paid}
      isAllPaidSo={expenses.length === 1}
      action={
        <LineAction of={title} to={reportPath(id)}>
          {t('expenses.home.actions.correct')}
        </LineAction>
      }
    />
  )
}

type UnfinishedProps = {
  item: Extract<Item, { kind: 'unfinished' }>
  currency: string
  words: Words
  isBusy: boolean
  onSave: WaitingProps['onSave']
  box: Box
}

function Unfinished({ item: { own, read }, currency, words, isBusy, onSave, box }: UnfinishedProps) {
  const { t } = useTranslation()
  const { reading } = own
  // Whoever saves it from here sees what is saved.
  const expense: Expense = read === null ? own.expense : { ...own.expense, ...seen(read) }
  const name = words.name(own)
  // The amount in the currency of the company can be missing, while what was paid is known.
  const isPaidOnly = expense.companyAmount === null && expense.amount !== null && expense.currency !== null
  return (
    <Line
      {...box}
      id={expense.id}
      name={name}
      to={expensePath(own)}
      where={words.placeOf(expense)}
      state={read === null ? <WhatIsLeft own={own} /> : t('expenses.home.waiting.sure')}
      amount={isPaidOnly ? expense.amount : expense.companyAmount}
      currency={isPaidOnly ? (expense.currency ?? currency) : currency}
      {...(!isPaidOnly && { paid: paidIn([expense], currency), isAllPaidSo: true })}
      action={
        read === null ? (
          <LineAction of={name} to={expensePath(own)}>
            {t(`expenses.home.actions.${reading.state === 'done' || reading.state === 'none' ? 'finish' : 'type'}`)}
          </LineAction>
        ) : (
          <LineAction of={name} busy={isBusy} onClick={() => onSave([{ own, read }])}>
            {t('expenses.home.actions.save')}
          </LineAction>
        )
      }
    />
  )
}

const seen = ({ spentOn, categoryId, amount, currency }: ContentRead) => ({ spentOn, categoryId, amount, currency })

/** What an expense still needs. Nothing was typed yet of a receipt that was just read, so nothing is called missing. */
function WhatIsLeft({ own: { expense, reading } }: { own: OwnExpense }) {
  const { t } = useTranslation()
  const { missing, merchant, amount } = expense
  if (reading.state === 'running') return <strong>{t('expenses.home.waiting.reading')}</strong>
  if (reading.state === 'failed') return <strong>{t('expenses.home.waiting.failed')}</strong>
  const isUntyped = merchant === null && amount === null
  if (reading.state === 'done' && (isUntyped || missing.length === 0)) {
    return (
      <strong>
        {reading.doubts > 0
          ? t('expenses.home.waiting.confirm', { count: reading.doubts })
          : t('expenses.home.waiting.read')}
      </strong>
    )
  }
  const [only] = missing
  return (
    <strong>
      {missing.length === 1 && isNamed(only)
        ? t(`expenses.home.missing.${only}`)
        : t('expenses.home.waiting.fill', { count: missing.length })}
    </strong>
  )
}

const NAMED = [
  ...(['spentOn', 'merchant', 'categoryId', 'country', 'currency'] as const),
  ...(['amount', 'companyAmount', 'lines', 'attendees'] as const),
  ...(['city', 'nights', 'meal', 'people'] as const),
]
/** The server can be newer than the page that is open. */
const isNamed = (field: string | undefined): field is (typeof NAMED)[number] =>
  (NAMED as readonly (string | undefined)[]).includes(field)
