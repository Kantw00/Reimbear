import { isCountry } from '@reimbear/core'
import { useCallback, useEffect, useEffectEvent, useId, useMemo, useRef, useState } from 'react'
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
import { aboveIn, type PolicyKind } from '../../../expenses/policy/answer.ts'
import { FACT_NAMES } from '../../../expenses/policy/useFactWords.ts'
import { ReadingNotice } from '../../../expenses/reading/ReadingNotice.tsx'
import type { Reader } from '../../../expenses/reading/useReader.ts'
import { useReading } from '../../../expenses/reading/useReading.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { BookingAnswer } from './BookingAnswer.tsx'
import { FactFields } from './FactFields.tsx'
import { FindingsAndReasons } from './FindingsAndReasons.tsx'
import { ForeignTaxes } from './ForeignTaxes.tsx'
import { isTypedInDate } from './fieldAt.ts'
import {
  type Expense,
  type Form,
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
import { PolicyAnswer } from './PolicyAnswer.tsx'
import { EVERY_FACT, factsUnder, isMeal, NO_RULE } from './policyUse.ts'
import { ReadMark } from './ReadMark.tsx'
import { Reason } from './Reason.tsx'
import { ReceiptBeside } from './ReceiptBeside.tsx'
import { kindOf } from './readingFields.ts'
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
import { WhoCanHelp } from './WhoCanHelp.tsx'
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
  ...FACT_NAMES,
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

  const { rates, context, setDay, countPeople } = useContextOf(lists)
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
    context: { ...lists, ...context, facts: formLists.facts, person: user?.name ?? null },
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
  /** What was said for the policy under a category that was left since. */
  const setAside = useRef<Parameters<typeof factsUnder>[2]>({})
  /** What was there when the page opened. What the policy says of anything else has just come out. */
  const [openedAs] = useState(expense)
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

  /** What the policy says stands beside what it is about. Under another category, it has to be asked again. */
  const isJudged = expense !== null && expense.categoryId === form.categoryId
  const policy = isJudged ? expense.policy : null
  const missing = new Set<string>(
    isJudged ? [...expense.missing, ...(policy?.amounts ?? []).flatMap((one) => one.missing)] : [],
  )
  // Most of the time the person was there too. They take themselves out when not.
  const atTable = ({ attendees }: Form) => (attendees.length === 0 && user ? { attendees: [user.name] } : {})
  /** The category where the server counts the people, while this page could not read the policy that says so. */
  const counting = missing.has('people') && !context.countsPeople?.has(form.categoryId ?? '') ? form.categoryId : null
  const countAtTable = useEffectEvent((categoryId: string) => {
    countPeople(categoryId)
    // An expense that was only opened stays as it is, and whoever was asked before has answered.
    if (categoryId !== openedAs?.categoryId && !context.asksWho.has(categoryId)) change(atTable)
  })
  useEffect(() => {
    if (counting !== null) countAtTable(counting)
  }, [counting])

  if (sending.outcome) return <Outcome {...sending.outcome} companyCurrency={lists.companyCurrency} />

  const { failure, findings } = sending
  const error: ErrorOf = (part) => sending.error(part) ?? (failure?.part === part ? errorText(failure.code) : undefined)
  /** That the receipt is missing is said and explained where it would be. In a report, the report asks for it. */
  const asksForReceipt = sending.toExplain.includes('receipt-required')
  const category = lists.categories.find((one) => one.id === form.categoryId)
  const kind = category?.kind ?? null
  const booking = policy?.booking ?? null
  const isOnSlip = ({ kind, level }: Expense['findings'][number]) =>
    kind === 'policy-amount'
      ? aboveIn(policy).some((above) => above.level === level)
      : kind === 'policy-booking' && booking?.late === true
  const others = findings.filter(
    (finding) => !(asksForReceipt && finding.kind === 'receipt-required') && !isOnSlip(finding),
  )
  const isOnTheWay = receipt.state !== 'none'
  const isChanged = draft.isDirty()
  const isBlocked = target === '' && findings.some(({ level }) => level === 'block')
  const waits = isOnTheWay
    ? t('expenses.form.waits.receipt')
    : readFields.doubted.length > 0
      ? t('expenses.form.waits.fields', { count: readFields.doubted.length })
      : isBlocked
        ? t(others.some(({ level }) => level === 'block') ? 'expenses.form.waits.rule' : 'policy.form.help.waits')
        : null
  const sentBack = report?.single ? report.steps.slice(-1).find(({ reason }) => reason !== null) : undefined

  function changeCategory(categoryId: string | null) {
    const asksWho = categoryId !== null && context.asksWho.has(categoryId)
    const under = factsUnder(kindOf(categoryId, lists), form, setAside.current, formLists.facts ?? EVERY_FACT)
    setAside.current = under.aside
    readFields.edit('kind', (now) => ({ categoryId, ...under.facts, ...(asksWho && atTable(now)) }))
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

  /** Where the person says why, when the expense is sent from here. A report asks when it is sent itself. */
  const reasonOf = (about: PolicyKind) =>
    sending.toExplain.includes(about) ? (
      <Reason
        kind={about}
        text={sending.reasonFor(about)}
        onReason={(text) => sending.explain(about, text)}
        reader={formLists.manager}
      />
    ) : (
      target !== '' && <p>{t('policy.form.why.inReport')}</p>
    )
  const isNews = expense !== openedAs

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
        <PaidFields
          draft={draft}
          context={context}
          reading={readFields}
          recent={formLists.recent}
          error={error}
          hasPolicy={formLists.hasPolicy}
          facts={
            <FactFields
              form={form}
              context={context}
              kind={kind}
              inPolicy={(formLists.hasPolicy && formLists.facts) || NO_RULE}
              booking={booking}
              missing={missing}
              reading={readFields}
              error={error}
            >
              {expense && booking && (
                <BookingAnswer
                  form={form}
                  expense={expense}
                  booking={booking}
                  isNew={isNews}
                  reason={reasonOf('policy-booking')}
                />
              )}
            </FactFields>
          }
          answer={
            expense &&
            policy && (
              <PolicyAnswer
                form={form}
                expense={expense}
                currency={lists.companyCurrency}
                isNew={isNews}
                reason={reasonOf('policy-amount')}
              />
            )
          }
        />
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
        {category && context.asksWho.has(category.id) && (
          <WhoTookPart
            people={form.attendees}
            isMeal={category.kind === 'meal' || (lists.countsPeople.has(category.id) && isMeal(category.kind))}
            change={change}
            error={error('attendees') ?? error('people')}
          />
        )}
        {others.length > 0 && (
          <div className={styles.wide}>
            <FindingsAndReasons
              findings={others}
              asked={sending.toExplain.filter((kind) => others.some((finding) => finding.kind === kind))}
              reasonFor={sending.reasonFor}
              onReason={sending.explain}
            />
            {formLists.hasPolicy && others.some(({ level }) => level === 'block') && (
              <WhoCanHelp by="rule" ask={expense?.ask ?? null} />
            )}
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
  /** The categories where the server counts the people, although this page could not read the policy that says so. */
  const [counted, setCounted] = useState<readonly string[]>([])
  const context = useMemo<FormContext>(
    () => ({
      ...lists,
      asksWho: new Set([...lists.asksWho, ...counted]),
      countsPeople: new Set([...lists.countsPeople, ...counted]),
      standardRate: rates?.country?.standard ?? onlyRate(lists.home, rates),
    }),
    [lists, rates, counted],
  )
  const countPeople = (categoryId: string) => {
    if (!context.countsPeople?.has(categoryId)) setCounted([...counted, categoryId])
  }
  const setDay = (next: string | null) => {
    if (next !== spentOn) setSpentOn(next)
  }
  return { rates, context, setDay, countPeople }
}
