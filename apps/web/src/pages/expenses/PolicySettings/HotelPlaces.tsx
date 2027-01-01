import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { Alert, Button, useToast } from '../../../components/index.ts'
import { writeLimit } from '../../../expenses/limits.ts'
import { type Language, useLocale, useTranslation } from '../../../i18n/index.ts'
import { ConfigurePage } from '../configure/ConfigurePage.tsx'
import { countryName } from '../configure/format.ts'
import { TextButton } from '../configure/TextButton.tsx'
import { usePermission } from '../configure/usePermission.ts'
import { BackLink } from './Parts.tsx'
import { AmountDialog, NewPlace, RemovalDialog } from './PlaceDialogs.tsx'
import styles from './Places.module.css'
import { PlacesSearch } from './PlacesSearch.tsx'
import { PlacesTable } from './PlacesTable.tsx'
import { currentRow, type PlaceRow, rowsOf } from './placeRows.ts'
import type { HotelPlace, OfficialOutcome, Policy } from './policyTypes.ts'
import { useAskForSheet } from './sheetStore.ts'
import { useCities } from './useCities.ts'

/** What the page of the official list hands over, so that taking it over can be undone. */
export type Taken = Pick<OfficialOutcome, 'added' | 'changed' | 'taken'>

/** What was just taken over, as long as the page is open. It leaves the address, which outlives the page. */
function useTaken() {
  const { state } = useLocation()
  const navigate = useNavigate()
  const [taken, setTaken] = useState(() => state as Taken | null)
  useEffect(() => {
    if (state !== null) void navigate('.', { replace: true, state: null })
  }, [state, navigate])
  return { taken, forget: () => setTaken(null) }
}

/** What a night in a hotel may cost, for each city and each country. */
export function HotelPlaces() {
  const { t, i18n } = useTranslation()
  const language = i18n.language as Language
  const isAdmin = usePermission('settings.manage')
  const places = useApi(() => api.GET('/api/policy/places', { params: { query: { language } } }), [language])
  const policy = useApi(() => api.GET('/api/policy'), [])
  const [isAdding, setAdding] = useState(false)
  const { taken, forget } = useTaken()
  useAskForSheet()
  const level = policy.data?.rules.hotels.level ?? 'off'
  return (
    <ConfigurePage
      title={t('policySettings.places.title')}
      intro={`${t('policySettings.places.intro')} ${t(`policySettings.places.above.${level}`)}`}
      action={isAdmin && <Button onClick={() => setAdding(true)}>{t('policySettings.places.add')}</Button>}
      asked={[places, policy]}
    >
      {places.data && policy.data && (
        <PlaceList
          places={places.data.places}
          currency={places.data.currency}
          level={policy.data.rules.hotels.level}
          isAdmin={isAdmin}
          isAdding={isAdding}
          onAdding={setAdding}
          taken={taken}
          onUndone={forget}
          onChanged={places.reload}
        />
      )}
    </ConfigurePage>
  )
}

type PlaceListProps = {
  places: HotelPlace[]
  currency: string
  level: Policy['rules']['hotels']['level']
  isAdmin: boolean
  /** The dialog for a new one is open. */
  isAdding: boolean
  onAdding: (isAdding: boolean) => void
  /** What the official list did, when it was just taken over. */
  taken: Taken | null
  onUndone: () => void
  onChanged: () => Promise<void>
}

type Asked = { kind: 'change' | 'remove'; row: PlaceRow } | { kind: 'elsewhere' } | null

function PlaceList(list: PlaceListProps) {
  const { places, currency, level, isAdmin, isAdding, onAdding, taken, onUndone, onChanged } = list
  const { t } = useTranslation()
  const locale = useLocale()
  const navigate = useNavigate()
  const toast = useToast()
  const [search, setSearch] = useState('')
  const [asked, setAsked] = useState<Asked>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const wanted = useDeferredValue(search.trim())
  const { cities } = useCities(search.trim() || null)
  const elsewhere = places.find(({ country }) => country === null) ?? null

  const rows = useMemo(
    () =>
      rowsOf(places, {
        ...{ wanted, locale, cityIds: wanted === '' ? [] : (cities ?? []).map(({ cityId }) => cityId) },
        countryOf: (code) => countryName(code, locale),
        regionOf: (region) => t(`policySettings.regions.${region}`),
      }),
    [places, wanted, cities, locale, t],
  )
  const range = useMemo(() => {
    const amounts = places.map(({ amount }) => amount)
    return [Math.min(...amounts), Math.max(...amounts)] as const
  }, [places])

  const change = useCallback((row: PlaceRow) => setAsked({ kind: 'change', row }), [])
  const remove = useCallback((row: PlaceRow) => setAsked({ kind: 'remove', row }), [])
  const close = () => {
    setAsked(null)
    onAdding(false)
  }
  const dialog = {
    onChanged,
    onClose: close,
    onDone: (message: string) => {
      close()
      toast.show({ kind: 'success', message })
    },
  }
  const night = elsewhere && writeLimit(elsewhere.amount, currency, locale)

  return (
    <div className={styles.list}>
      <BackLink to={EXPENSE_PATHS.rules}>{t('shell.pages.rules')}</BackLink>
      {level === null && <Alert>{t('policySettings.places.off')}</Alert>}
      {taken && (
        <Undo
          taken={taken}
          onChanged={onChanged}
          onUndone={() => {
            onUndone()
            // The button that had the focus is gone.
            title.current?.focus()
          }}
        />
      )}
      <section className={styles.elsewhere} aria-labelledby="elsewhere">
        <div>
          <h2 ref={title} id="elsewhere" tabIndex={-1}>
            {t('policySettings.places.elsewhere')}
          </h2>
          <p>{t('policySettings.places.elsewhereFor')}</p>
        </div>
        <div className={styles.night}>
          <strong data-none={night === null || undefined}>{night ?? t('policySettings.places.nothing')}</strong>
          {isAdmin && (
            <TextButton
              aria-label={t(night === null ? 'policySettings.places.enterElsewhere' : 'configure.parts.changeOf', {
                name: t('policySettings.places.elsewhere'),
              })}
              onClick={() => setAsked({ kind: 'elsewhere' })}
            >
              {t(night === null ? 'policySettings.places.enter' : 'configure.parts.change')}
            </TextButton>
          )}
        </div>
      </section>
      <div className={styles.tools}>
        <PlacesSearch value={search} onChange={setSearch} />
        {isAdmin && (
          <div className={styles.many}>
            <Button variant="secondary" onClick={() => void navigate(EXPENSE_PATHS.policyPaste)}>
              {t('policySettings.paste.title')}
            </Button>
            <Button variant="secondary" onClick={() => void navigate(EXPENSE_PATHS.policyOfficial)}>
              {t('policySettings.official.button')}
            </Button>
          </div>
        )}
      </div>
      {rows.length > 0 ? (
        <PlacesTable
          // Another search starts at its first lines again.
          key={wanted}
          rows={rows}
          range={range}
          elsewhere={elsewhere?.amount ?? null}
          currency={currency}
          onChange={isAdmin ? change : undefined}
          onRemove={isAdmin ? remove : undefined}
        />
      ) : (
        <div className={styles.none} role="status">
          {wanted === '' ? (
            <p>{t('policySettings.places.empty')}</p>
          ) : (
            <>
              <p>
                {t('policySettings.places.notFound', { name: wanted })}{' '}
                {night === null
                  ? t('policySettings.places.noneThere')
                  : t('policySettings.places.elsewhereThere', { amount: night })}
              </p>
              {isAdmin && (
                <TextButton onClick={() => onAdding(true)}>
                  {t('policySettings.places.addNamed', { name: wanted })}
                </TextButton>
              )}
            </>
          )}
        </div>
      )}
      {isAdding && (
        <NewPlace
          {...dialog}
          currency={currency}
          // What was looked for and not found is most likely what is missing.
          searched={rows.length === 0 ? wanted : ''}
          found={rows.length === 0 ? (cities?.[0] ?? null) : null}
        />
      )}
      {asked?.kind === 'change' && <AmountDialog {...dialog} currency={currency} of={currentRow(asked.row, places)} />}
      {asked?.kind === 'elsewhere' && <AmountDialog {...dialog} currency={currency} of={{ elsewhere }} />}
      {asked?.kind === 'remove' && (
        <RemovalDialog
          {...dialog}
          row={currentRow(asked.row, places)}
          currency={currency}
          elsewhere={elsewhere?.amount ?? null}
        />
      )}
    </div>
  )
}

type UndoProps = { taken: Taken; onChanged: () => Promise<void>; onUndone: () => void }

/** Offers to undo what the official list did. What anybody added or changed since stays. */
function Undo({ taken: { added, changed, taken }, onChanged, onUndone }: UndoProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const errorText = useErrorText('policy')
  const [isBusy, setBusy] = useState(false)

  async function undo() {
    setBusy(true)
    const { data, error } = await api.POST('/api/policy/official-nights/undo', { body: { places: taken } })
    await onChanged()
    setBusy(false)
    if (error) return toast.show({ kind: 'danger', message: errorText(codeOf(error)) })
    onUndone()
    const { left } = data
    toast.show({
      kind: 'success',
      message:
        left === 0 ? t('policySettings.official.undone') : t('policySettings.official.undoneBut', { count: left }),
    })
  }

  return (
    <Alert kind="success" title={t('policySettings.official.taken')}>
      <p>
        {[
          ...(added > 0 ? [t('policySettings.official.added', { count: added })] : []),
          ...(changed > 0 ? [t('policySettings.official.changed', { count: changed })] : []),
          t('policySettings.official.look'),
        ].join(' ')}
      </p>
      <Button variant="secondary" className={styles.undo} loading={isBusy} onClick={() => void undo()}>
        {t('policySettings.official.undo')}
      </Button>
    </Alert>
  )
}
