import { type Country, todayIn } from '@reimbear/core'
import { type SubmitEvent, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link, useNavigate } from 'react-router'
import { api } from '../../../api/client.ts'
import { useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { Alert, Button, Checkbox, Select, TextField, useToast } from '../../../components/index.ts'
import { DeleteExpenses } from '../../../expenses/DeleteExpenses/DeleteExpenses.tsx'
import { deleteExpense } from '../../../expenses/DeleteExpenses/deleteExpense.ts'
import { DateField, Findings } from '../../../expenses/index.ts'
import type { AfterDeletion } from '../../../expenses/lastList.ts'
import { isSentBack } from '../../../expenses/SentBack/SentBackBefore.tsx'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { Calculation } from './Calculation.tsx'
import { EXAMPLE, kilometresText, LONGEST, metresOf, SHORTEST } from './distance.ts'
import { reportPath } from './Outcome.tsx'
import type { DraftReport, SendResult } from './reportRoutes.ts'
import styles from './TripForm.module.css'
import {
  type Category,
  type Settings,
  type StoredTrip,
  saveTrip,
  sendTrip,
  type TripContent,
  type Vehicle,
} from './trip.ts'
import { useEstimate } from './useEstimate.ts'
import { VehicleDialog } from './VehicleDialog.tsx'
import { VehicleField } from './VehicleField.tsx'
import { classesOf, optionOf } from './vehicles.ts'

/** Where a trip went. */
export type Gone = { to: 'approval'; reportId: string; way: string } | { to: 'report'; report: DraftReport }

type TripFormProps = {
  /** The trip to change, or null for a new one. */
  stored: StoredTrip | null
  /** The report of its own in which a trip that was sent came back. */
  single: DraftReport | null
  vehicles: readonly Vehicle[]
  onVehicle: (vehicle: Vehicle) => void
  categories: readonly Category[]
  /** The drafts that the trip can go into, or null when they could not be loaded. */
  drafts: readonly DraftReport[] | null
  /** The report that the person came from. It is chosen beforehand for a new trip when it is one of the drafts. */
  proposed: string | null
  settings: Settings
  /** The vehicle in the form, which names the page. */
  vehicle: Vehicle | undefined
  onChooseVehicle: (id: string) => void
  onGone: (gone: Gone) => void
}

type Refusal = { at: 'save' | 'send'; code: string; findings: NonNullable<SendResult['findings']> }

/** The trip, what it pays, and the buttons that send it or keep it. */
export function TripForm(props: TripFormProps) {
  const { stored, single, vehicles, onVehicle, categories, drafts, settings, vehicle, onChooseVehicle, onGone } = props
  const proposed = (stored === null && drafts?.find(({ id }) => id === props.proposed)?.id) || null
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText('oneExpense')
  const toast = useToast()
  const navigate = useNavigate()

  // As the server has it: the day of the country of the company, wherever the person is.
  const today = () => todayIn(settings.country as Country, new Date())

  const [from, setFrom] = useState(stored?.from ?? '')
  const [to, setTo] = useState(stored?.to ?? '')
  const [distance, setDistance] = useState(stored ? kilometresText(stored.metres, locale) : '')
  const [bothWays, setBothWays] = useState(false)
  /** What the last tick made of the distance. Taking the tick back gives exactly what was there before. */
  const swapped = useRef<{ from: string; to: string } | null>(null)
  const [spentOn, setSpentOn] = useState<string | null>(() => stored?.spentOn ?? today())
  const [note, setNote] = useState(stored?.note ?? '')
  const [categoryId, setCategoryId] = useState(stored ? (stored.categoryId ?? '') : usualCategory(categories))
  /** The report that is chosen, or an empty text for none. */
  const [draftId, setDraftId] = useState(single ? '' : (stored?.reportId ?? proposed ?? ''))

  const [dialog, setDialog] = useState<'add' | 'change' | null>(null)
  const [isChecked, setChecked] = useState(false)
  const [busy, setBusy] = useState<'send' | 'keep' | null>(null)
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  // A new trip keeps its id until it is saved, however often that is tried.
  const [id] = useState(() => stored?.id ?? crypto.randomUUID())
  /** The trip as the server has it, once it does. */
  const [known, setKnown] = useState(stored)
  const [isDeleting, setDeleting] = useState(false)
  const form = useRef<HTMLFormElement>(null)

  const metres = metresOf(distance)
  const day = spentOn ?? today()
  const options =
    useApi(() => api.GET('/api/mileage/options', { params: { query: { day } } }), [day]).data?.options ?? []
  const estimate = useEstimate({ expenseId: stored?.id, vehicle, spentOn, metres })
  const isInFuture = estimate.code === 'DATE_IN_FUTURE'

  const draft = drafts?.find((report) => report.id === draftId)
  /** The trip is in this draft already, and stays there. */
  const isInDraft = draftId !== '' && draftId === stored?.reportId

  const needed = {
    from: from.trim() === '',
    to: to.trim() === '',
    distance: metres === null,
    date: spentOn === null,
    vehicle: vehicle === undefined,
    category: categoryId === '',
  }
  const errorOf = (field: keyof typeof needed) =>
    isChecked && needed[field]
      ? t(`expenses.mileage.needed.${field}`, {
          // As the field reads them: it takes the point of 20.000 for a decimal mark.
          least: kilometresText(SHORTEST, locale),
          most: kilometresText(LONGEST, locale),
          example: kilometresText(EXAMPLE, locale),
        })
      : undefined

  function content(): TripContent | null {
    if (metres === null || spentOn === null || !vehicle || isInFuture) return null
    if (Object.values(needed).some(Boolean)) return null
    const reportId = draftId || (single?.id ?? null)
    const places = { from: from.trim(), to: to.trim(), note: note.trim() || null }
    return { ...places, spentOn, vehicleId: vehicle.id, metres, categoryId, reportId }
  }

  /** From where to where, with words in the place of what is not typed yet. */
  function way(): string {
    const places = {
      from: from.trim() || t('expenses.mileage.slip.start'),
      to: to.trim() || t('expenses.mileage.slip.end'),
    }
    return t(`expenses.mileage.slip.${bothWays ? 'wayBack' : 'way'}`, places)
  }

  async function leave(doing: 'send' | 'keep') {
    if (busy) return
    // The fields say what they lack before the first of them takes the focus.
    flushSync(() => setChecked(true))
    const trip = content()
    if (trip === null) {
      form.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-needed]')?.focus()
      return
    }
    setBusy(doing)
    setRefusal(null)
    const saved = await saveTrip(id, trip, known)
    if ('code' in saved) {
      setRefusal({ at: 'save', code: saved.code, findings: [] })
      return setBusy(null)
    }
    setKnown(saved)
    if (doing === 'keep' || isInDraft) return keep(await placeToKeep())
    if (draft) return onGone({ to: 'report', report: draft })

    const { code, reportId, findings = [] } = await sendTrip(saved, stored?.said)
    if (code === null && reportId !== null) return onGone({ to: 'approval', reportId, way: way() })
    setRefusal({ at: 'send', code: code ?? 'UNKNOWN', findings })
    setBusy(null)
  }

  /** Where My expenses shows the trip that was kept. One that somebody sent back waits for the person there. */
  async function placeToKeep(): Promise<string> {
    if (draft) return t('expenses.mileage.added.text', { title: draft.title })
    const { data } = single ? await api.GET('/api/reports/{id}', { params: { path: { id: single.id } } }) : {}
    const last = data?.steps.at(-1)
    return t(`expenses.form.toast.${last && isSentBack(last) ? 'waiting' : 'later'}`)
  }

  function keep(message: string) {
    toast.show({ kind: 'success', title: t('expenses.mileage.saved.title'), message })
    void navigate(isInDraft ? reportPath(draftId) : EXPENSE_PATHS.home)
  }

  function sayBothWays(isBoth: boolean) {
    setBothWays(isBoth)
    const other =
      swapped.current?.to === distance
        ? swapped.current.from
        : metres === null
          ? null
          : kilometresText(isBoth ? metres * 2 : metres / 2, locale)
    swapped.current = other === null ? null : { from: distance, to: other }
    if (other !== null) setDistance(other)
  }

  async function remove(): Promise<string | null> {
    const refusal = await deleteExpense(id)
    if (refusal !== null) return refusal.code
    toast.show({ kind: 'success', message: t('expenses.delete.done', { count: 1 }) })
    const from = drafts?.find((report) => report.id === (known?.reportId ?? proposed))
    const deleted = [id, ...(single ? [single.id] : [])]
    void navigate(from ? reportPath(from.id) : EXPENSE_PATHS.home, {
      replace: true,
      state: { deleted } satisfies AfterDeletion,
    })
    return null
  }

  function saveVehicle(changed: Vehicle) {
    setDialog(null)
    onVehicle(changed)
  }

  return (
    <>
      <form
        ref={form}
        noValidate
        className={styles.split}
        onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
          event.preventDefault()
          void leave('send')
        }}
      >
        <div className={styles.form}>
          {single && (
            <Alert>
              {t('expenses.mileage.back.text')} <Link to={reportPath(single.id)}>{t('expenses.mileage.back.see')}</Link>
            </Alert>
          )}
          <div className={styles.pair}>
            <TextField
              label={t('expenses.mileage.fields.from')}
              error={errorOf('from')}
              value={from}
              maxLength={200}
              onChange={(event) => setFrom(event.target.value)}
            />
            <TextField
              label={t('expenses.mileage.fields.to')}
              error={errorOf('to')}
              value={to}
              maxLength={200}
              onChange={(event) => setTo(event.target.value)}
            />
          </div>
          {stored ? (
            // Only the whole way is stored, so nobody knows whether it was doubled already.
            <p className={styles.wholeWay}>{t('expenses.mileage.fields.storedWay')}</p>
          ) : (
            <Checkbox
              label={t('expenses.mileage.fields.bothWays')}
              hint={bothWays ? t('expenses.mileage.fields.wholeWay') : undefined}
              checked={bothWays}
              onChange={(event) => sayBothWays(event.target.checked)}
            />
          )}
          <div className={styles.pair}>
            <TextField
              label={t('expenses.mileage.fields.distance')}
              error={errorOf('distance')}
              inputMode="decimal"
              autoComplete="off"
              value={distance}
              onChange={(event) => setDistance(event.target.value)}
            />
            <DateField
              label={t('expenses.mileage.fields.date')}
              error={isInFuture ? errorText('DATE_IN_FUTURE') : errorOf('date')}
              value={spentOn}
              onChange={setSpentOn}
            />
          </div>
          <VehicleField
            vehicles={vehicles}
            vehicle={vehicle}
            error={errorOf('vehicle')}
            onChoose={onChooseVehicle}
            onOpen={setDialog}
          />
          <TextField
            label={t('expenses.mileage.fields.note')}
            optional
            value={note}
            maxLength={500}
            onChange={(event) => setNote(event.target.value)}
          />
          <Select
            label={t('expenses.mileage.fields.category')}
            error={errorOf('category')}
            value={categoryId}
            onChange={(event) => setCategoryId(event.target.value)}
          >
            <option value="" disabled>
              {t('expenses.mileage.fields.chooseCategory')}
            </option>
            {categories.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
          <Select
            label={t('expenses.mileage.fields.report')}
            hint={
              draftId !== '' && draftId === proposed
                ? t('expenses.form.report.proposed')
                : t(`expenses.mileage.fields.${drafts ? 'reportHint' : 'reportsFailed'}`)
            }
            value={draftId}
            onChange={(event) => setDraftId(event.target.value)}
          >
            <option value="">{t('expenses.mileage.fields.noReport')}</option>
            {drafts?.map(({ id, title }) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </Select>
        </div>
        <Calculation
          {...{ ...estimate, metres, spentOn, vehicle, settings }}
          code={isInFuture ? null : estimate.code}
          way={way()}
          option={vehicle && optionOf(options, vehicle)}
          lacksClass={vehicle?.optionId === null && classesOf(options, vehicle.kind).length > 0}
          onChooseClass={() => setDialog('change')}
        />
        {/* After the amount, so that nobody sends a trip on a phone without having seen what it pays. */}
        <div className={styles.leave}>
          {refusal && (
            <Alert kind="danger" title={t(`expenses.mileage.refused.${refusal.at}`)}>
              {errorText(refusal.code)}
              <Findings findings={refusal.findings} className={styles.findings} />
            </Alert>
          )}
          <div className={styles.buttons}>
            <Button type="submit" loading={busy === 'send'}>
              {t(`expenses.mileage.actions.${isInDraft ? 'save' : draftId === '' ? 'send' : 'add'}`)}
            </Button>
            {!isInDraft && (
              <Button variant="secondary" loading={busy === 'keep'} onClick={() => void leave('keep')}>
                {t('expenses.mileage.actions.later')}
              </Button>
            )}
            {known && (
              <Button variant="quiet" disabled={busy !== null} onClick={() => setDeleting(true)}>
                {t('expenses.delete.action')}
              </Button>
            )}
          </div>
        </div>
      </form>
      {/* Beside the form: what is sent in the dialog would send the trip too. */}
      {isDeleting && known && (
        <DeleteExpenses
          expenses={[{ id, receiptId: null, wasSent: stored?.wasSent ?? false }]}
          onClose={() => setDeleting(false)}
          onDelete={remove}
        />
      )}
      {dialog && (
        <VehicleDialog
          vehicle={dialog === 'change' ? (vehicle ?? null) : null}
          options={options}
          onClose={() => setDialog(null)}
          onSaved={saveVehicle}
        />
      )}
    </>
  )
}

/** Trips have no kind that a receipt could show, so theirs is the first category without one. The person can choose. */
function usualCategory(categories: readonly Category[]): string {
  return categories.find(({ kind }) => kind === null)?.id ?? ''
}
