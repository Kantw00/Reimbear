import { type CSSProperties, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { Button, Skeleton, VisuallyHidden } from '../../../components/index.ts'
import { limitParts } from '../../../expenses/limits.ts'
import { type Language, useLocale, useTranslation } from '../../../i18n/index.ts'
import { PrintedBear } from '../../../illustrations/index.ts'
import { useTheme } from '../../../theme/ThemeProvider.tsx'
import { lightVariables } from '../Mileage/Paper.tsx'
import { Above, Rate } from './Above.tsx'
import { type Destination, destinationOf, keyOf } from './destination.ts'
import { PlaceSearch } from './PlaceSearch.tsx'
import { type FoundPlaces, type PolicySheet, readTrip, type Trip } from './policyRoutes.ts'
import { Slip } from './Slip.tsx'
import styles from './Till.module.css'

type TillProps = {
  sheet: PolicySheet
  /** The places of the company itself. */
  own: FoundPlaces
  destination: Destination | null
  onDestination: (destination: Destination | null) => void
}

/** One says where one goes, and the slip for the trip comes out of the slot. */
export function Till({ sheet, own, destination, onDestination }: TillProps) {
  const { t, i18n } = useTranslation()
  const { theme, mode, showBear } = useTheme()
  const language = i18n.language as Language
  const place = keyOf(destination)
  const { data, code, reload } = useApi<Trip>(
    async () => (destination === null ? {} : readTrip(destination, language)),
    [place, language],
  )
  const title = useRef<HTMLHeadingElement>(null)
  const [departure, setDeparture] = useState<string | null>(null)
  /** Whether a slip was asked for on this page. The one that it opens with is already out. */
  const [isPrinting, setPrinting] = useState(false)
  const isTitleNext = useRef(false)
  const [typed, setTyped] = useState<string | null>(null)
  const [typedFor, setTypedFor] = useState(place)
  // The field would name one place above the slip of another, for example after “back”.
  if (typedFor !== place) {
    setTypedFor(place)
    setTyped(null)
  }

  useEffect(() => {
    if (data === null || !isTitleNext.current) return
    isTitleNext.current = false
    title.current?.focus()
  }, [data])

  function choose(next: Destination | null) {
    setTyped(null)
    isTitleNext.current = next !== null
    if (next !== null) setPrinting(true)
    if (next !== null && keyOf(next) === place) title.current?.focus()
    else onDestination(next)
  }

  const paper = useMemo(() => lightVariables(theme.colors.light), [theme])
  // The honey of the brand is the main colour of the dark theme. On a dark screen a field of it would dazzle.
  const { primary, onPrimary } = theme.colors.dark
  const ground = mode === 'light' ? { '--rb-policy-ground': primary, '--rb-policy-ink': onPrimary } : {}
  const isIdle = destination === null
  const name = data && (data.place ? (data.place.city ?? data.place.countryName) : t('policy.page.elsewhere'))
  const { hotels, meals } = sheet.rules

  function onPaper() {
    if (isIdle) return <p className={styles.waiting}>{t('policy.page.waiting')}</p>
    if (data) return <Slip trip={data} sheet={sheet} departure={departure} onDeparture={setDeparture} title={title} />
    if (code !== null) return <NoSlip code={code} onRetry={reload} />
    return (
      <div role="status">
        <VisuallyHidden>{t('common.loading')}</VisuallyHidden>
        <Skeleton lines={5} height="2rem" />
      </div>
    )
  }

  return (
    <div className={styles.till} style={ground as CSSProperties} data-chosen={(!isIdle && code === null) || undefined}>
      <div className={styles.ask}>
        <PlaceSearch chosen={name} typed={typed} onType={setTyped} onChoose={choose} />
        <Keys own={own} place={place} onChoose={choose} />
      </div>
      <div className={styles.printer} data-bear={(isIdle && showBear) || undefined}>
        <div className={styles.slot} />
        {isIdle && showBear && (
          <div className={styles.bear}>
            <PrintedBear tone={mode === 'light' ? 'honey' : 'bark'} />
            <p>{t('policy.page.waiting')}</p>
          </div>
        )}
        <div className={styles.out}>
          <div
            key={`${place} ${data !== null}`}
            className={styles.shadow}
            data-printing={(isPrinting && data !== null) || undefined}
          >
            <div className={styles.paper} style={paper}>
              {onPaper()}
            </div>
          </div>
        </div>
      </div>
      <div className={styles.rules}>
        {data && <Above trip={data} />}
        {(hotels.level !== null || meals.level !== null) && (
          <p>
            {t('policy.page.included')} {hotels.level !== null && t('policy.page.breakfastIncluded')}
          </p>
        )}
        {data && <Rate trip={data} />}
      </div>
    </div>
  )
}

type KeysProps = { own: FoundPlaces; place: string; onChoose: (destination: Destination) => void }

/** The places of the company with what a night may cost there, as the keys of the till. */
function Keys({ own: { places, elsewhere, currency }, place, onChoose }: KeysProps) {
  const { t } = useTranslation()
  const id = useId()
  const keys = places.map((each) => ({
    destination: destinationOf(each),
    name: each.city ?? each.countryName,
    night: each.night,
  }))
  const last = t(`policy.page.${keys.length > 0 ? 'elsewhere' : 'everywhere'}`)
  const all = [
    ...keys,
    ...(elsewhere === null ? [] : [{ destination: 'elsewhere' as const, name: last, night: elsewhere }]),
  ]
  if (all.length === 0) return null
  return (
    <div className={styles.places}>
      <p id={id}>{t('policy.page.keys')}</p>
      <ul aria-labelledby={id}>
        {all.map(({ destination, name, night }) => {
          const key = keyOf(destination)
          return (
            <li key={key}>
              <button type="button" aria-pressed={key === place} onClick={() => onChoose(destination)}>
                <span>{name}</span> {night !== null && <KeyAmount amount={night} currency={currency} />}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function KeyAmount({ amount, currency }: { amount: number; currency: string }) {
  const { figures, isCurrencyFirst } = limitParts(amount, currency, useLocale())
  return (
    <strong>
      {isCurrencyFirst && <small>{currency}&nbsp;</small>}
      {figures}
      {!isCurrencyFirst && <small>&nbsp;{currency}</small>}
    </strong>
  )
}

/** On the paper in place of a slip: an address can name a place that there is not, and a server can be away. */
function NoSlip({ code, onRetry }: { code: string; onRetry: () => Promise<void> }) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  if (code === 'UNKNOWN_PLACE' || code === 'INVALID_REQUEST') {
    return (
      <p role="alert" className={styles.waiting}>
        {t('policy.page.slip.unknown')}
      </p>
    )
  }
  return (
    <div role="alert" className={styles.failed}>
      <p>{errorText(code)}</p>
      <Button variant="secondary" onClick={() => void onRetry()}>
        {t('policy.page.slip.again')}
      </Button>
    </div>
  )
}
