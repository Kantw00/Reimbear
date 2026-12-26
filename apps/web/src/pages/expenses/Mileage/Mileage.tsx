import { useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { api } from '../../../api/client.ts'
import { useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { Button, EmptyState, Skeleton, VisuallyHidden } from '../../../components/index.ts'
import { type MapsStatus, readMaps } from '../../../expenses/maps/mapsRoutes.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { NoAnswer } from '../../Unreachable.tsx'
import styles from './Mileage.module.css'
import { Added, Locked, Sent } from './Outcome.tsx'
import type { DraftReport } from './reportRoutes.ts'
import { type Gone, TripForm } from './TripForm.tsx'
import { type Category, type Settings, type StoredTrip, tripOf, type Vehicle, type VehicleKind } from './trip.ts'

/** A trip with one’s own vehicle: a new one, or one that is not sent. */
export function Mileage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [turn, setTurn] = useState(0)
  function another() {
    setTurn(turn + 1)
    if (id !== undefined) void navigate(EXPENSE_PATHS.mileage)
  }
  return <TripPage key={`${id} ${turn}`} id={id} onAnother={another} />
}

type Loaded = {
  /** The trip of the address, null for a new one, or `none` when there is no such trip. */
  trip: StoredTrip | null | 'none'
  vehicles: Vehicle[]
  categories: Category[]
  settings: Settings
  /** Null when they could not be loaded. A new trip does without. */
  reports: DraftReport[] | null
  /** Null when it could not be asked. The distance is then typed. */
  maps: MapsStatus | null
}

async function load(id: string | undefined): Promise<{ data?: Loaded; error?: unknown }> {
  const [vehicles, categories, settings, reports, maps, expense] = await Promise.all([
    api.GET('/api/vehicles'),
    api.GET('/api/categories'),
    api.GET('/api/accounting-settings'),
    api.GET('/api/reports', { params: { query: { state: 'draft', limit: 100 } } }),
    readMaps(),
    id === undefined ? null : api.GET('/api/expenses/{id}', { params: { path: { id } } }),
  ])
  const isGone = expense?.error?.code === 'NOT_FOUND'
  const error = vehicles.error ?? categories.error ?? settings.error ?? (isGone ? undefined : expense?.error)
  if (error || !vehicles.data || !categories.data || !settings.data) return { error: error ?? {} }
  const trip = expense === null ? null : ((expense.data && tripOf(expense.data)) ?? 'none')
  // Only the list of drafts tells whether the trip can still change.
  if (trip !== null && trip !== 'none' && trip.reportId !== null && !reports.data) return { error: {} }
  const lists = { ...vehicles.data, ...categories.data, reports: reports.data?.reports ?? null }
  return { data: { trip, ...lists, settings: settings.data, maps: maps.data ?? null } }
}

function TripPage({ id, onAnother }: { id: string | undefined; onAnother: () => void }) {
  const { t } = useTranslation()
  const { data, code, reload } = useApi(() => load(id), [id])
  if (data === null) {
    if (code !== null) return <NoAnswer code={code} onRetry={reload} />
    return (
      <>
        <Head kind="car" />
        <div className={styles.loading}>
          <VisuallyHidden>{t('common.loading')}</VisuallyHidden>
          {['one', 'two', 'three', 'four'].map((field) => (
            <Skeleton key={field} shape="block" height="3rem" />
          ))}
        </div>
      </>
    )
  }
  if (data.trip === 'none') return <NoTrip />
  return <Trip {...data} trip={data.trip} onAnother={onAnother} />
}

type TripProps = Loaded & { trip: StoredTrip | null; onAnother: () => void }

function Trip({ trip, categories, settings, reports, maps, onAnother, ...loaded }: TripProps) {
  const proposed = useSearchParams()[0].get('report')
  const [vehicles, setVehicles] = useState(loaded.vehicles)
  const [vehicleId, setVehicleId] = useState(trip?.vehicleId)
  const [gone, setGone] = useState<Gone | null>(null)

  // A trip keeps the vehicle that it has, removed or not.
  const offered = vehicles.filter(({ id, archived }) => !archived || id === trip?.vehicleId)
  const vehicle = offered.find(({ id }) => id === vehicleId) ?? offered[0]
  const own = reports?.find(({ id }) => id === trip?.reportId)
  const isSent = trip !== null && trip.reportId !== null && !own

  function putVehicle(changed: Vehicle) {
    const isKnown = vehicles.some(({ id }) => id === changed.id)
    setVehicles(isKnown ? vehicles.map((one) => (one.id === changed.id ? changed : one)) : [...vehicles, changed])
    if (!changed.archived) setVehicleId(changed.id)
  }

  function content() {
    if (isSent) return <Locked reportId={trip.reportId ?? ''} />
    if (gone?.to === 'report') return <Added {...gone.report} onAnother={onAnother} />
    if (gone) return <Sent reportId={gone.reportId} way={gone.way} onAnother={onAnother} />
    return (
      <TripForm
        stored={trip}
        single={own?.single ? own : null}
        vehicles={offered}
        onVehicle={putVehicle}
        // A trip has no place for the guests that some categories ask for.
        categories={categories.filter(
          ({ id, archived, needsAttendees }) => id === trip?.categoryId || !(archived || needsAttendees),
        )}
        drafts={reports?.filter(({ single }) => !single) ?? null}
        proposed={proposed}
        settings={settings}
        maps={maps}
        vehicle={vehicle}
        onChooseVehicle={setVehicleId}
        onGone={setGone}
      />
    )
  }

  return (
    <>
      <Head kind={vehicle?.kind ?? 'car'} />
      {content()}
    </>
  )
}

function Head({ kind }: { kind: VehicleKind }) {
  const { t } = useTranslation()
  const title = t(`expenses.mileage.title.${kind}`)
  return (
    <header className={styles.head}>
      <title>{t('common.documentTitle', { page: title })}</title>
      <h1>{title}</h1>
      <p>{t('expenses.mileage.intro')}</p>
    </header>
  )
}

/** There is no such trip, or it is an expense of another kind. */
function NoTrip() {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const navigate = useNavigate()
  const title = t('expenses.mileage.gone.title')
  return (
    <>
      <title>{t('common.documentTitle', { page: title })}</title>
      <EmptyState
        titleLevel={1}
        title={title}
        action={<Button onClick={() => void navigate(EXPENSE_PATHS.home)}>{t('expenses.mileage.gone.home')}</Button>}
      >
        {errorText('NOT_FOUND')}
      </EmptyState>
    </>
  )
}
