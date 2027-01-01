import { isCountry } from '@reimbear/core'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { api } from '../../../api/client.ts'
import { useErrorText } from '../../../api/errors.ts'
import { useSession } from '../../../api/session.tsx'
import { useApi } from '../../../api/useApi.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { Alert, Button, Select, useToast } from '../../../components/index.ts'
import { DeleteExpenses } from '../../../expenses/DeleteExpenses/DeleteExpenses.tsx'
import { deleteExpense } from '../../../expenses/DeleteExpenses/deleteExpense.ts'
import type { AfterDeletion } from '../../../expenses/lastList.ts'
import { ReadingNotice } from '../../../expenses/reading/ReadingNotice.tsx'
import type { Reader } from '../../../expenses/reading/useReader.ts'
import { useReading } from '../../../expenses/reading/useReading.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { DoubtedFacts } from './DoubtedFacts.tsx'
import { FindingsAndReasons } from './FindingsAndReasons.tsx'
import { ForeignTaxes } from './ForeignTaxes.tsx'
import { isTypedInDate } from './fieldAt.ts'
import {
  type Expense,
  type FormContext,
  hasLikelyYear,
  isAsPrinted,
  leftOut,
  type PartWithProblem,
  problemsOf,
} from './form.ts'
import { LeavingDialog } from './LeavingDialog.tsx'
import { LostReceipt } from './LostReceipt.tsx'
import styles from './NewExpense.module.css'
import { Outcome } from './Outcome.tsx'
import { PaidFields } from './PaidFields.tsx'
import { ReadMark } from './ReadMark.tsx'
import { ReceiptBeside } from './ReceiptBeside.tsx'
import type { ReportOfExpense } from './reportRoutes.ts'
import { SavingState } from './SavingState.tsx'
import { useDraft } from './useDraft.ts'
import type { FormLists, Lists } from './useFormLists.ts'
import { useIsSlow, useLeaving } from './useLeaving.ts'
import { useReadFields } from './useReadFields.ts'
import { useReceipt } from './useReceipt.ts'
import { type ErrorOf, useSending } from './useSending.ts'
import { useWayOfTaxes } from './useWayOfTaxes.ts'
import { VatLines, type VatRates } from './VatLines.tsx'
import { WhatApproversSee } from './WhatApproversSee.tsx'
import { WhoTookPart } from './WhoTookPart.tsx'

/** How the page names each part that can be left out of what is saved. */
const PART_NAMES = {
  merchant: 'expenses.form.merchant',
  merchantLatin: 'expenses.form.latin',
  spentOn: 'expenses.form.date',
  amount: 'expenses.form.amount',
  companyAmount: 'expenses.form.converted.cardLabel',
  lines: 'expenses.form.vat.legend',
  taxes: 'expenses.form.taxes.legend',
  tip: 'expenses.form.tip.label',
  attendees: 'expenses.form.people.tookPart',
} as const satisfies Record<PartWithProblem, string>

type OwnExpenseProps = {
  id: string
  /** The receipt that starts a new expense. */
  file?: File | null
  /** The expense on the server, or null for a new one. */
  stored: Expense | null
  /** Where the expense is: a draft, or what was made for it alone when it was sent before. */
  report: ReportOfExpense | null
  /** The report that a new expense was begun from. It is chosen beforehand when it is a draft. */
  proposed?: string | null
  formLists: FormLists
  lists: Lists
  reader: Reader
  /** The server has a new expense. */
  onCreated?: () => void
  /** Leaves what is typed, and shows the expense as the server has it. */
  onReload: () => void
}

/** An expense that waits with its owner: its receipt, its fields, and the ways to let it go. */
export function OwnExpense({
  id,
  file = null,
  stored,
  report,
  proposed = null,
  formLists,
  lists,
  reader,
  onCreated,
  onReload,
}: OwnExpenseProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const toast = useToast()
  const navigate = useNavigate()
  const user = useSession().user
  const waitingId = useId()

  const { rates, context, setDay } = useContextOf(lists)
  const draft = useDraft(id, stored, context)
  const { form, expense, change, save } = draft
  setDay(form.spentOn)
  const readWay = useWayOfTaxes(draft, lists.taxMode, formLists.reload)

  const keepReceipt = useCallback(
    (receiptId: string) => {
      // What was confirmed was said of the receipt that was there before.
      change(() => ({ receiptId, confirmed: [] }))
      void save()
    },
    [change, save],
  )
  const receipt = useReceipt(form.receiptId, { beforeSending: reader.sayShown, onStored: keepReceipt })
  const sendFile = receipt.send
  const hasStarted = useRef(false)
  useEffect(() => {
    if (file === null || hasStarted.current) return
    hasStarted.current = true
    void sendFile(file)
  }, [file, sendFile])

  const [openedWith] = useState(form.receiptId)
  const reading = useReading({
    receipt: receipt.receipt,
    isNew: form.receiptId !== openedWith,
    isOn: reader.status?.on ?? null,
    reload: receipt.reload,
  })
  const readFields = useReadFields({
    draft,
    reading,
    context: { ...context, ...lists, facts: formLists.facts, person: user?.name ?? null },
  })
  const problems = problemsOf(form, context)
  const [chosen, setChosen] = useState<string | null>(null)
  const heldIn = report && !report.single && report.id === expense?.reportId ? report.id : ''
  const isProposed = chosen === null && heldIn === '' && formLists.reports.some(({ id }) => id === proposed)
  const target = chosen ?? ((isProposed && proposed) || heldIn)
  const sending = useSending({
    id,
    draft,
    problems,
    companyCurrency: lists.companyCurrency,
    home: lists.home,
    taxMode: lists.taxMode,
    readWay,
    heldIn,
    target,
    onSaved: () => {
      toast.show({
        kind: 'success',
        title: t('expenses.form.toast.saved'),
        message: t('expenses.form.toast.upToDate'),
      })
      void navigate(EXPENSE_PATHS.report.replace(':id', heldIn))
    },
  })

  // What was typed and stays on this page: the server would not take it yet, or has no place for it.
  const isInHand = sending.outcome === null && expense?.kind !== 'mileage'
  const unsaved = isInHand
    ? leftOut(form, context).map((part) => t(PART_NAMES[part], { currency: lists.companyCurrency }))
    : []
  if (isInHand && sending.hasReasons) unsaved.push(t('expenses.form.save.reason'))
  const isFileAway = isInHand && receipt.state !== 'none'
  const path = EXPENSE_PATHS.expense.replace(':id', id)
  const leaving = useLeaving({ path, draft, holdsMore: unsaved.length > 0 || isFileAway })

  const [isDeleting, setDeleting] = useState(false)
  const isNew = useRef(stored === null)
  /** The first save puts the expense in the address, but not over another page that was asked for. */
  const isKept = useRef(false)
  const { isWaiting } = leaving
  /** "Save for later" was pressed, and the server has not answered yet. */
  const [isKeeping, setKeeping] = useState(false)
  const isKeepingSlow = useIsSlow(isKeeping)
  const isSlow = isKeepingSlow || leaving.isSlow
  useEffect(() => {
    if (!isNew.current || isKept.current || isWaiting || expense === null) return
    isNew.current = false
    onCreated?.()
  }, [expense, isWaiting, onCreated])

  if (sending.outcome) return <Outcome {...sending.outcome} companyCurrency={lists.companyCurrency} />

  const { failure, findings } = sending
  const error: ErrorOf = (part) => sending.error(part) ?? (failure?.part === part ? errorText(failure.code) : undefined)
  /** That the receipt is missing is said and explained where it would be. In a report, the report asks for it. */
  const asksForReceipt = sending.toExplain.includes('receipt-required')
  const others = asksForReceipt ? findings.filter(({ kind }) => kind !== 'receipt-required') : findings
  const category = lists.categories.find((one) => one.id === form.categoryId)
  const isOnTheWay = receipt.state !== 'none'
  const isChanged = draft.isDirty()
  const isBlocked = target === '' && findings.some(({ level }) => level === 'block')
  const waits = isOnTheWay
    ? t('expenses.form.waits.receipt')
    : readFields.doubted.length > 0
      ? t('expenses.form.waits.fields', { count: readFields.doubted.length })
      : isBlocked
        ? t('expenses.form.waits.rule')
        : null
  const sentBack = report?.single ? report.steps.slice(-1).find(({ reason }) => reason !== null) : undefined

  function changeCategory(categoryId: string | null) {
    const asksWho = categoryId !== null && lists.asksWho.has(categoryId)
    readFields.edit('kind', ({ attendees }) => ({
      categoryId,
      // Most of the time the person was there too. They take themselves out when not.
      ...(asksWho && attendees.length === 0 && user && { attendees: [user.name] }),
    }))
  }

  /** Where an expense that is saved, and not sent, is found again. */
  function placeOf({ missing }: Expense): string {
    if (heldIn !== '') return t('expenses.form.toast.inReport', { title: report?.title ?? '' })
    const waits = sentBack !== undefined || missing.length > 0 || readFields.doubted.length > 0
    return t(`expenses.form.toast.${waits ? 'waiting' : 'later'}`)
  }

  async function keepForLater() {
    if (expense !== null || draft.isDirty()) {
      isKept.current = true
      setKeeping(true)
      const saved = await save()
      setKeeping(false)
      // The person did not wait for it.
      if (!isKept.current) return
      if (saved === null) {
        isKept.current = false
        return
      }
      // Otherwise the person is asked first, and nothing says that all is well.
      if (unsaved.length === 0) {
        toast.show({ kind: 'success', title: t('expenses.form.toast.saved'), message: placeOf(saved) })
      }
    }
    void navigate(EXPENSE_PATHS.home)
  }

  async function remove(): Promise<string | null> {
    const refusal = await deleteExpense(id, draft.headers)
    if (refusal !== null) return refusal.code
    draft.close()
    leaving.release()
    toast.show({ kind: 'success', message: t('expenses.delete.done', { count: 1 }) })
    const from = heldIn || (formLists.reports.some((one) => one.id === proposed) && proposed)
    const deleted = [id, ...(report ? [report.id] : [])]
    void navigate(from ? EXPENSE_PATHS.report.replace(':id', from) : EXPENSE_PATHS.home, {
      replace: true,
      state: { deleted } satisfies AfterDeletion,
    })
    return null
  }

  function stay() {
    isKept.current = false
    setKeeping(false)
    leaving.stay()
  }

  function go() {
    if (!isKeeping) return leaving.go()
    isKept.current = false
    leaving.release()
    void navigate(EXPENSE_PATHS.home)
  }

  const fields = (
    <form
      className={styles.form}
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        if (waits === null) void sending.send()
      }}
      onInput={({ target }) => readFields.hold(target)}
      onKeyDown={(event) => isTypedInDate(event.target, event) && readFields.hold(event.target)}
    >
      <ReadingNotice reading={reading} status={reader.status} onFill={readFields.fill} isFilled={readFields.isFilled} />
      <div className={styles.grid} inert={sending.isSending}>
        <PaidFields draft={draft} context={context} reading={readFields} recent={formLists.recent} error={error} />
        {isAsPrinted(form.country, context) ? (
          <ForeignTaxes
            form={form}
            context={context}
            reading={readFields}
            error={error('taxes')}
            tipError={error('tip')}
          />
        ) : (
          <VatLines
            form={form}
            context={context}
            rates={rates}
            reading={readFields}
            error={error('lines')}
            tipError={error('tip')}
          />
        )}
        <div data-field="categoryId">
          <Select
            label={t('expenses.form.category')}
            value={form.categoryId ?? ''}
            onChange={({ target }) => changeCategory(target.value || null)}
            error={error('categoryId')}
          >
            <option value="">{t('expenses.form.chooseCategory')}</option>
            {lists.categories
              .filter((one) => !one.archived || one.id === form.categoryId)
              .map((one) => (
                <option key={one.id} value={one.id}>
                  {one.name}
                </option>
              ))}
          </Select>
          <ReadMark name="kind" reading={readFields} value={null} />
          <DoubtedFacts reading={readFields} />
        </div>
        <Select
          label={t('expenses.form.project')}
          optional
          value={form.projectId ?? ''}
          onChange={({ target }) => change(() => ({ projectId: target.value || null }))}
          error={failure?.code === 'UNKNOWN_PROJECT' ? errorText(failure.code) : undefined}
        >
          <option value="">{t('expenses.form.noProject')}</option>
          {lists.projects
            .filter((one) => !one.archived || one.id === form.projectId)
            .map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
        </Select>
        {category?.needsAttendees && (
          <WhoTookPart
            people={form.attendees}
            isMeal={category.kind === 'meal'}
            change={change}
            error={error('attendees')}
          />
        )}
        {others.length > 0 && (
          <div className={styles.wide}>
            <FindingsAndReasons
              findings={others}
              asked={sending.toExplain}
              reasonFor={sending.reasonFor}
              onReason={sending.explain}
            />
          </div>
        )}
        <Select
          className={styles.wide}
          label={t('expenses.form.report.label')}
          hint={
            formLists.reportsCode
              ? errorText(formLists.reportsCode)
              : t(`expenses.form.report.${isProposed ? 'proposed' : 'hint'}`)
          }
          value={target}
          onChange={(event) => setChosen(event.target.value)}
        >
          <option value="">{t('expenses.form.report.none')}</option>
          {heldIn !== '' && !formLists.reports.some((one) => one.id === heldIn) && (
            <option value={heldIn}>{report?.title}</option>
          )}
          {formLists.reports.map((one) => (
            <option key={one.id} value={one.id}>
              {one.title}
            </option>
          ))}
        </Select>
      </div>
      <WhatApproversSee reading={reading} form={form} compared={readFields.compared} />
      <SavingState draft={draft} failure={failure} unsaved={unsaved} onReload={onReload} />
      {target !== '' && sending.hasReasons && <p className={styles.under}>{t('expenses.form.reasons.notInReport')}</p>}
      <div className={styles.save}>
        <Button
          type="submit"
          loading={sending.isSending}
          disabled={waits !== null}
          aria-describedby={waits === null ? undefined : waitingId}
        >
          {t(
            target === ''
              ? 'expenses.form.save.send'
              : target === heldIn
                ? 'expenses.form.save.save'
                : 'expenses.form.save.add',
          )}
        </Button>
        {(heldIn === '' || target !== heldIn) && (
          <Button variant="secondary" disabled={isOnTheWay || sending.isSending} onClick={() => void keepForLater()}>
            {t('expenses.form.save.later')}
          </Button>
        )}
        {expense !== null && (
          <Button variant="quiet" disabled={sending.isSending} onClick={() => setDeleting(true)}>
            {t('expenses.delete.action')}
          </Button>
        )}
        {waits !== null && <p id={waitingId}>{waits}</p>}
      </div>
    </form>
  )

  if (expense?.kind === 'mileage') {
    return (
      <Alert>
        <p>{t('expenses.form.trip.text')}</p>
        <Link to={EXPENSE_PATHS.trip.replace(':id', id)}>{t('expenses.form.trip.open')}</Link>
      </Alert>
    )
  }
  return (
    <>
      <p className={styles.intro}>
        {t(
          isOnTheWay
            ? 'expenses.form.intro.sending'
            : form.receiptId === null
              ? 'expenses.form.intro.without'
              : reading.state === 'done'
                ? 'expenses.form.intro.read'
                : 'expenses.form.intro.receipt',
        )}
      </p>
      {sentBack?.reason && (
        <Alert
          kind="danger"
          title={
            sentBack.by
              ? t('expenses.form.sentBack.by', { name: sentBack.by.name })
              : t('expenses.form.sentBack.nobody')
          }
        >
          <q>{sentBack.reason}</q>
        </Alert>
      )}
      <div ref={sending.root}>
        <ReceiptBeside
          receipt={receipt}
          hasReceipt={form.receiptId !== null}
          reader={reader}
          lost={
            asksForReceipt && (
              <div inert={sending.isSending}>
                <LostReceipt
                  findings={findings.filter(({ kind }) => kind === 'receipt-required')}
                  reason={sending.reasonFor('receipt-required')}
                  onReason={(text) => sending.explain('receipt-required', text)}
                  error={sending.reasonError}
                />
              </div>
            )
          }
        >
          {fields}
        </ReceiptBeside>
      </div>
      {isDeleting && expense !== null && (
        <DeleteExpenses expenses={[expense]} onClose={() => setDeleting(false)} onDelete={remove} />
      )}
      <LeavingDialog
        open={leaving.isAsked || isSlow}
        isSlow={isSlow}
        losses={[
          ...(isChanged ? [t('expenses.form.leave.changes')] : []),
          ...(receipt.state === 'sending' ? [t('expenses.form.leave.receipt')] : []),
          ...(receipt.state === 'failed' ? [t('expenses.form.leave.receiptFailed')] : []),
          ...unsaved,
        ]}
        waits={receipt.state === 'sending' && !isChanged && unsaved.length === 0}
        onStay={stay}
        onGo={go}
      />
    </>
  )
}

/** Where we have no rules, a single rate that the company entered is the usual one. Of several, a person chooses. */
function onlyRate(home: string, rates: VatRates | null): number | null {
  const [first, ...others] = rates?.own ?? []
  return isCountry(home) || others.length > 0 ? null : (first?.rate ?? null)
}

/** What the form depends on. The VAT rates are those of the day of the receipt, or of today while it has none. */
function useContextOf(lists: Lists) {
  const [spentOn, setSpentOn] = useState<string | null>(null)
  /** Those of the last day that was answered: they stay while those of another one are on their way. */
  const [rates, setRates] = useState<VatRates | null>(null)
  const day = spentOn !== null && hasLikelyYear(spentOn) ? spentOn : lists.today
  const { data } = useApi(() => api.GET('/api/vat-rates', { params: { query: { day } } }), [day])
  if (data !== null && data !== rates) setRates(data)
  const context = useMemo<FormContext>(
    () => ({ ...lists, standardRate: rates?.country?.standard ?? onlyRate(lists.home, rates) }),
    [lists, rates],
  )
  const setDay = (next: string | null) => {
    if (next !== spentOn) setSpentOn(next)
  }
  return { rates, context, setDay }
}
