import { type SubmitEvent, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link, useNavigate } from 'react-router'
import { api } from '../../../api/client.ts'
import { companyDay } from '../../../api/companyTime.ts'
import { useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { Alert, Button, Checkbox, Select, TextField, useToast } from '../../../components/index.ts'
import { DeleteExpenses } from '../../../expenses/DeleteExpenses/DeleteExpenses.tsx'
import { deleteExpense } from '../../../expenses/DeleteExpenses/deleteExpense.ts'
import { DateField, Findings } from '../../../expenses/index.ts'
import type { AfterDeletion } from '../../../expenses/lastList.ts'
import type { MapsStatus } from '../../../expenses/maps/mapsRoutes.ts'
import { isSentBack } from '../../../expenses/SentBack/SentBackBefore.tsx'
import type { Explanation } from '../../../expenses/saidBefore.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { useExplainFirst } from '../Report/useExplainFirst.tsx'
import { Calculation } from './Calculation.tsx'
import { DistanceField } from './DistanceField.tsx'
import { distanceText, LIMITS } from './distance.ts'
import { MeasuredDistance, SetUpDistance, WhereAddressesGo } from './MeasuredDistance.tsx'
import { reportPath } from './Outcome.tsx'
import { PlaceField } from './PlaceField.tsx'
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
import { useDistance } from './useDistance.ts'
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
  /** Whether distances are measured, or null when that could not be asked. */
  maps: MapsStatus | null
  /** The vehicle in the form, which names the page. */
  vehicle: Vehicle | undefined
  onChooseVehicle: (id: string) => void
  onGone: (gone: Gone) => void
}

type Refusal = { at: 'save' | 'send'; code: string; findings: NonNullable<SendResult['findings']> }

/** The trip, what it pays, and the buttons that send it or keep it. */
export function TripForm(props: TripFormProps) {
  const { stored, single, vehicles, onVehicle, categories, drafts, settings, maps, vehicle, onChooseVehicle, onGone } =
    props
  const proposed = (stored === null && drafts?.find(({ id }) => id === props.proposed)?.id) || null
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText('oneExpense')
  const toast = useToast()
  const navigate = useNavigate()

  // As the server has it: the day where the company is, wherever the person is.
  const today = () => companyDay(settings)

  const isMeasuring = maps?.on === true
  const unit = settings.distanceUnit === 'mile' ? 'mile' : 'km'
  const trip = useDistance({ stored, isOn: isMeasuring, kind: vehicle?.kind, unit, locale })
  const { from, to, distance, bothWays, measure } = trip
  const isOther = measure?.is === 'known' && !measure.isUsed && distance !== null
  /** The person is in the field of a place, and may still choose an address. */
  const [isChoosing, setChoosing] = useState(false)
  const distanceField = useRef<HTMLInputElement>(null)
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
  const { explainFirst, dialog: why } = useExplainFirst(t('expenses.mileage.actions.send'))

  const day = spentOn ?? today()
  const options =
    useApi(() => api.GET('/api/mileage/options', { params: { query: { day } } }), [day]).data?.options ?? []
  const estimate = useEstimate({ expenseId: stored?.id, vehicle, spentOn, distance: trip.sent })
  const isInFuture = estimate.code === 'DATE_IN_FUTURE'

  const draft = drafts?.find((report) => report.id === draftId)
  /** The trip is in this draft already, and stays there. */
  const isInDraft = draftId !== '' && draftId === stored?.reportId

  const needed = {
    from: from.text.trim() === '',
    to: to.text.trim() === '',
    distance: distance === null,
    date: spentOn === null,
    vehicle: vehicle === undefined,
    category: categoryId === '',
  }
  const errorOf = (field: keyof typeof needed) =>
    isChecked && needed[field]
      ? t(`expenses.mileage.needed.${field === 'distance' && unit === 'mile' ? 'distanceInMiles' : field}`, {
          // As the field reads them: it takes the point of 20.000 for a decimal mark.
          least: distanceText(LIMITS[unit].least, locale),
          most: distanceText(LIMITS[unit].most, locale),
          example: distanceText(LIMITS[unit].example, locale),
        })
      : undefined

  function content(): TripContent | null {
    if (trip.sent === null || spentOn === null || !vehicle || isInFuture) return null
    if (Object.values(needed).some(Boolean)) return null
    const reportId = draftId || (single?.id ?? null)
    const about = { note: note.trim() || null, spentOn, vehicleId: vehicle.id, categoryId, reportId }
    return { ...trip.way, ...trip.sent, ...about }
  }

  /** From where to where, with words in the place of what is not typed yet. */
  function way(): string {
    const places = {
      from: from.text.trim() || t('expenses.mileage.slip.start'),
      to: to.text.trim() || t('expenses.mileage.slip.end'),
    }
    return t(`expenses.mileage.slip.${bothWays ? 'wayBack' : 'way'}`, places)
  }

  async function leave(doing: 'send' | 'keep') {
    if (busy) return
    // The fields say what they lack before the first of them takes the focus.
    flushSync(() => setChecked(true))
    const wanted = content()
    if (wanted === null) {
      form.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-needed]')?.focus()
      return
    }
    setBusy(doing)
    setRefusal(null)
    const saved = await saveTrip(id, wanted, known)
    if ('code' in saved) {
      setRefusal({ at: 'save', code: saved.code, findings: [] })
      return setBusy(null)
    }
    setKnown(saved)
    if (doing === 'keep' || isInDraft) return keep(await placeToKeep())
    if (draft) return onGone({ to: 'report', report: draft })

    const { findings = [], from, to } = saved
    const said = stored?.said ?? []
    const about = { id, merchant: null, merchantLatin: null, trip: { from, to }, findings }
    explainFirst(
      [about],
      said,
      (more) => void sendNow(saved, [...said, ...more]),
      () => setBusy(null),
    )
  }

  async function sendNow(saved: StoredTrip, explanations: Explanation[]) {
    const { code, reportId, findings = [] } = await sendTrip(saved, explanations)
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
          {isMeasuring && <WhereAddressesGo provider={maps.provider} />}
          <div className={isMeasuring ? styles.places : styles.pair}>
            {(['from', 'to'] as const).map((end) => {
              const field = { label: t(`expenses.mileage.fields.${end}`), error: errorOf(end) }
              return isMeasuring ? (
                <PlaceField
                  key={end}
                  {...field}
                  place={trip[end]}
                  onChange={(place) => trip.setPlace(end, place)}
                  onFocused={setChoosing}
                />
              ) : (
                <TextField
                  key={end}
                  {...field}
                  value={trip[end].text}
                  maxLength={200}
                  onChange={({ target }) => trip.setPlace(end, { text: target.value, chosen: null, problem: null })}
                />
              )
            })}
          </div>
          {trip.knowsBothWays ? (
            <Checkbox
              label={t('expenses.mileage.fields.bothWays')}
              hint={bothWays ? t('expenses.mileage.fields.wholeWay') : undefined}
              checked={bothWays}
              onChange={(event) => trip.sayBothWays(event.target.checked)}
            />
          ) : (
            <p className={styles.wholeWay}>{t('expenses.mileage.fields.storedWay')}</p>
          )}
          <div className={styles.pair}>
            <DistanceField
              ref={distanceField}
              unit={unit}
              text={trip.text}
              onType={trip.typeDistance}
              between={trip.between}
              onAnswer={(chosen) => {
                trip.answer(chosen)
                // The answers leave the page, and the focus with them.
                distanceField.current?.focus()
              }}
              error={errorOf('distance')}
            />
            <SetUpDistance maps={maps} />
            {(isMeasuring || measure !== null) && (
              <MeasuredDistance
                // That an address is still to be chosen is said once the person has left the places.
                measure={isChoosing && !(from.chosen && to.chosen) && measure?.is === 'missing' ? null : measure}
                bothWays={bothWays}
                distance={distance}
                unit={unit}
                onTake={() => {
                  trip.takeMeasured()
                  // The button leaves the page.
                  distanceField.current?.focus()
                }}
              />
            )}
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
            hint={isOther ? t('expenses.mileage.measured.reason') : undefined}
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
          {...{ ...estimate, distance, spentOn, vehicle, settings }}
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
      {why}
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
