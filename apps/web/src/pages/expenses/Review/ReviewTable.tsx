import { formatAmount } from '@reimbear/core'
import { Fragment, type KeyboardEvent, useLayoutEffect, useRef, useState } from 'react'
import { useErrorText } from '../../../api/errors.ts'
import { Alert, Button, Skeleton, Spinner, VisuallyHidden } from '../../../components/index.ts'
import { merchantOf } from '../../../expenses/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { useChecked } from './checked.ts'
import { ExpenseComments } from './ExpenseComments.tsx'
import { ExpenseDetails } from './ExpenseDetails.tsx'
import { type Category, ExpenseRows, type Home } from './ExpenseRows.tsx'
import { NothingToReview } from './NothingToReview.tsx'
import { COLUMN_COUNT, ReportNote, ReportRow } from './ReportRow.tsx'
import { ReverseDialog } from './ReverseDialog.tsx'
import styles from './Review.module.css'
import { ReviewBar } from './ReviewBar.tsx'
import { type Expense, type Group, isFlagged, type ShownState, withProject } from './reviewData.ts'
import { SendBackDialog } from './SendBackDialog.tsx'
import { Pages, TableTools } from './TableTools.tsx'
import { useGridFocus } from './useGridFocus.ts'
import { useReviewActions } from './useReviewActions.ts'
import { useReviewPage } from './useReviewPage.ts'
import { useVatRates } from './useVatRates.ts'

type ReviewTableProps = {
  state: ShownState
  /** The days of the expenses, or null for all. */
  days: { from: string; to: string } | null
  /** The country of the company, and how it writes down the taxes there. */
  home: Home | null
  categories: readonly Category[]
  projects: readonly { id: string; name: string; archived: boolean }[]
}

/**
 * The accountant's table: the lines of a state by report and, of those to review, the account and the VAT to correct.
 */
export function ReviewTable({ state, days, home, categories, projects }: ReviewTableProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText()
  const { page, code, loading, reload, number, count, startedBefore, goesOn, restUnknown, forward, back } =
    useReviewPage(state, days)
  const { isChecked, check } = useChecked()
  const { ratesOf, askRates } = useVatRates()
  const [onlyToCheck, setOnlyToCheck] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const [talkingId, setTalkingId] = useState<string | null>(null)
  const [reversing, setReversing] = useState<Group | null>(null)
  const [isSendingBack, setSendingBack] = useState(false)
  const [reason, setReason] = useState('')

  const region = useRef<HTMLElement>(null)
  const table = useRef<HTMLTableElement>(null)
  const grid = useGridFocus(table, region)
  const editable = state === 'approved'

  const nameOf = (expense: Expense) =>
    merchantOf(expense) ??
    (expense.trip
      ? t('accounting.review.trip', { from: expense.trip.from, to: expense.trip.to })
      : t('accounting.review.noName'))
  const actions = useReviewActions({
    page: page?.expenses,
    reload,
    nameOf,
    editable,
    table,
    onDone: () => (table.current ? grid.focus() : region.current?.focus()),
  })
  const { groups, chosen, ticked, tick, tickOnly, correct, saving, isBusy } = actions

  // The button that asked for these lines went away with the ones before. The region held the focus since.
  const wasWaiting = useRef(false)
  useLayoutEffect(() => {
    if (wasWaiting.current && page !== null && document.activeElement === region.current) grid.start()
    wasWaiting.current = page === null
  })

  const name = t(`accounting.review.lists.${state}`)
  if (page === null) {
    return (
      <section
        ref={region}
        tabIndex={-1}
        className={styles.region}
        aria-label={name}
        aria-busy={code === null || undefined}
      >
        {code === null ? (
          <Waiting />
        ) : (
          <Alert kind="danger">
            <p>{errorText(code)}</p>
            <Button
              variant="secondary"
              loading={loading}
              onClick={() => {
                region.current?.focus()
                void reload()
              }}
            >
              {t('accounting.review.retry')}
            </Button>
          </Alert>
        )}
      </section>
    )
  }

  const expenses = groups.flatMap((group) => group.expenses)
  if (expenses.length === 0) {
    return (
      <section ref={region} tabIndex={-1} className={styles.region} aria-label={name}>
        {number === 1 && !loading ? <NothingToReview state={state} /> : <Waiting />}
      </section>
    )
  }

  const { currency } = page.totals
  const money = (amount: number) => formatAmount(amount, currency, locale)
  const isToCheck = (expense: Expense) => isFlagged(expense) && !isChecked(expense)
  const shown = groups
    .map((group) => ({ group, lines: group.expenses.filter((each) => !onlyToCheck || isToCheck(each)) }))
    .filter(({ lines }) => lines.length > 0)
  const shownIds = shown.map(({ group }) => group.report.id)
  const open = expenses.find(({ id }) => id === openId)

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    const { target, key } = event
    if (!(target instanceof HTMLElement) || target.closest('[data-comments]')) return
    if (key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      void actions.complete()
      return
    }
    // A field that is open keeps its keys.
    if (target.dataset.stop === undefined) return
    if (grid.move(event, target)) return event.preventDefault()
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const { report, expense: id } = target.closest('tr')?.dataset ?? {}
    const expense = expenses.find((each) => each.id === id)
    if (key === ' ' && target.dataset.stop !== 'select' && editable && report !== undefined) {
      tick(report, !ticked.has(report))
    } else if (key === 'o' && expense) setOpenId(expense.id)
    else if (key === 'c' && expense && isToCheck(expense)) check(expense)
    else return
    event.preventDefault()
  }

  const turnBy = (go: (() => void) | null) =>
    go === null || loading
      ? null
      : () => {
          actions.forget()
          setTalkingId(null)
          region.current?.focus()
          go()
        }

  return (
    <section ref={region} tabIndex={-1} className={styles.region} aria-label={name}>
      {code !== null && <Alert kind="danger">{errorText(code)}</Alert>}
      <TableTools
        all={page.totals.expenses}
        toCheck={expenses.filter(isToCheck).length}
        isPart={count > 1}
        onlyToCheck={onlyToCheck}
        onOnlyToCheck={setOnlyToCheck}
        editable={editable}
      />
      {shown.length === 0 && <p>{t('accounting.review.nothingToCheck')}</p>}
      {shown.length > 0 && (
        <table
          ref={table}
          // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: a table that the arrows go through is a grid
          role="grid"
          aria-label={name}
          aria-busy={loading || undefined}
          className={styles.table}
          onKeyDown={onKeyDown}
          onFocus={(event) => grid.onFocus(event.target)}
          onBlur={(event) => grid.onBlur(event.relatedTarget)}
        >
          <thead>
            <tr data-row="head">
              <th scope="col">
                {editable ? (
                  <input
                    type="checkbox"
                    data-stop="select"
                    tabIndex={-1}
                    aria-label={t('accounting.review.selectAll')}
                    checked={shownIds.every((id) => ticked.has(id))}
                    onChange={(event) => tickOnly(event.target.checked ? shownIds : [])}
                  />
                ) : (
                  <VisuallyHidden>{t('accounting.review.columns.select')}</VisuallyHidden>
                )}
              </th>
              <th scope="col">{t('accounting.review.columns.date')}</th>
              <th scope="col">{t('accounting.review.columns.expense')}</th>
              <th scope="col">{t('accounting.review.columns.account')}</th>
              <th scope="col">{t('accounting.review.columns.rate')}</th>
              <th scope="col" data-end>
                {t('accounting.review.columns.vat')}
              </th>
              <th scope="col" data-end>
                {currency}
              </th>
              <th scope="col">
                <VisuallyHidden>{t('accounting.review.columns.more')}</VisuallyHidden>
              </th>
            </tr>
          </thead>
          {shown.map(({ group, lines }) => {
            const { report } = group
            const canReverse = !editable && report.reversesId === null && !report.reversed
            return (
              <tbody key={report.id}>
                <ReportRow
                  group={group}
                  currency={currency}
                  ticked={ticked.has(report.id)}
                  onTick={editable ? (on) => tick(report.id, on) : null}
                  onReverse={canReverse ? () => setReversing(group) : null}
                />
                <ReportNote
                  group={group}
                  isPeriod={days !== null}
                  startsBefore={report.id === startedBefore}
                  goesOn={report.id === goesOn}
                  isRestUnknown={report.id === restUnknown}
                  refusal={actions.refusals.get(report.id)}
                />
                {lines.map((expense) => (
                  <Fragment key={expense.id}>
                    <ExpenseRows
                      expense={expense}
                      name={nameOf(expense)}
                      currency={currency}
                      home={home}
                      editable={editable}
                      saving={saving.has(expense.id)}
                      ticked={ticked.has(report.id)}
                      isChecked={isChecked(expense)}
                      categories={categories}
                      rates={ratesOf(expense.spentOn)}
                      onRates={() => askRates(expense.spentOn)}
                      onCorrect={(change) => correct(expense, change)}
                      onOpen={() => setOpenId(expense.id)}
                      talking={talkingId === expense.id}
                      onTalk={() => setTalkingId(talkingId === expense.id ? null : expense.id)}
                    />
                    {talkingId === expense.id && (
                      <tr className={styles.said} data-comments>
                        <td colSpan={COLUMN_COUNT}>
                          <ExpenseComments
                            reportId={report.id}
                            expenseId={expense.id}
                            of={nameOf(expense)}
                            closed={report.state === 'reimbursed'}
                            onClose={() => {
                              setTalkingId(null)
                              grid.focus()
                            }}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            )
          })}
        </table>
      )}
      <Pages number={number} count={count} back={turnBy(back)} forward={turnBy(forward)} />
      <p className={styles.foot}>{t('accounting.review.foot')}</p>
      {editable && (
        <ReviewBar
          chosen={chosen}
          toCheck={chosen.flatMap((group) => group.expenses).filter(isToCheck).length}
          money={money}
          isBusy={isBusy}
          isCompleting={isBusy && !isSendingBack}
          onSendBack={() => setSendingBack(true)}
          onComplete={() => void actions.complete()}
        />
      )}
      {open && (
        <ExpenseDetails
          key={open.id}
          expense={open}
          name={nameOf(open)}
          currency={currency}
          isChecked={isChecked(open)}
          onCheck={() => {
            check(open)
            setOpenId(null)
            // Its line may be gone with the dialog, when only those to check are shown.
            actions.moveFocus()
          }}
          projects={editable ? projects.filter(({ id, archived }) => !archived || id === open.project?.id) : null}
          saving={saving.has(open.id)}
          onProject={(projectId) => correct(open, withProject(projectId))}
          onClose={() => setOpenId(null)}
        />
      )}
      {isSendingBack && (
        <SendBackDialog
          chosen={chosen}
          money={money}
          reason={reason}
          onReason={setReason}
          busy={isBusy}
          onConfirm={async () => {
            // For those that did not go back, the reason is still there.
            if (await actions.sendBack(reason.trim())) setReason('')
            setSendingBack(false)
            actions.moveFocus()
          }}
          onClose={() => setSendingBack(false)}
        />
      )}
      {reversing && (
        <ReverseDialog
          group={reversing}
          amount={money(reversing.report.amount)}
          onClose={() => setReversing(null)}
          onDone={async () => {
            await actions.renew()
            setReversing(null)
            actions.moveFocus()
          }}
        />
      )}
    </section>
  )
}

/** In place of the table while it is on its way. */
function Waiting() {
  return (
    <div className={styles.waiting}>
      <Spinner />
      {Array.from({ length: 8 }, (_, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a grey line is its position
        <Skeleton key={index} shape="block" height="2rem" />
      ))}
    </div>
  )
}
