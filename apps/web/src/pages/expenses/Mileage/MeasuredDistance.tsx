import { can, type Distance, type DistanceUnit, formatDistance } from '@reimbear/core'
import { Link } from 'react-router'
import { useCompany } from '../../../api/company.tsx'
import { useErrorText } from '../../../api/errors.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { classNames } from '../../../components/classNames.ts'
import { Button } from '../../../components/index.ts'
import { type MapsStatus, TRIP_DISTANCE } from '../../../expenses/maps/mapsRoutes.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import styles from './MeasuredDistance.module.css'
import { type Measure, NOT_FOUND } from './useDistance.ts'

const PROVIDER = 'https://www.geoapify.com/'
const MAP = 'https://www.openstreetmap.org/copyright'

/**
 * Above the places: who receives what is typed there, and the attribution as the provider asks for it, which is the same
 * in every language.
 */
export function WhereAddressesGo({ provider }: { provider: string }) {
  const { t } = useTranslation()
  return (
    <div className={styles.quiet}>
      <p>{t('expenses.mileage.places.sent', { provider })}</p>
      <p className={styles.credits}>
        <a href={PROVIDER} target="_blank" rel="noreferrer">
          Powered by Geoapify
        </a>
        <a href={MAP} target="_blank" rel="noreferrer">
          © OpenStreetMap contributors
        </a>
      </p>
    </div>
  )
}

/** For whoever can set the measuring up, while it is not. Nobody else can do anything about it. */
export function SetUpDistance({ maps }: { maps: MapsStatus | null }) {
  const { t } = useTranslation()
  const { current } = useCompany()
  const isTheirs = maps !== null && !maps.on && maps.keyOf !== 'installation'
  if (!isTheirs || !can(current?.roles ?? [], 'settings.manage')) return null
  const isOff = maps.state === undefined || maps.state === 'off'
  return (
    <p className={classNames(styles.quiet, styles.below)}>
      {t(`expenses.mileage.measured.setUp.${isOff ? 'off' : 'stopped'}`)}{' '}
      <Link to={`${EXPENSE_PATHS.mileageRates}#${TRIP_DISTANCE}`}>
        {t(`expenses.mileage.measured.setUp.${isOff ? 'offLink' : 'stoppedLink'}`)}
      </Link>
    </p>
  )
}

type MeasuredDistanceProps = {
  measure: Measure | null
  bothWays: boolean
  /** What the distance is now, or null when there is none. */
  distance: Distance | null
  unit: DistanceUnit
  onTake: () => void
}

/** Below the distance: how much was measured, or why nothing was. Beside another distance, the way back to it. */
export function MeasuredDistance({ measure, bothWays, distance, unit, onTake }: MeasuredDistanceProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText('trip')

  function words(): string {
    if (measure === null) return ''
    if (measure.is === 'asked') return t('expenses.mileage.measured.asking')
    if (measure.is === 'missing') {
      if (measure.why === NOT_FOUND) return t('expenses.mileage.measured.notFound')
      return measure.why === 'NOT_CHOSEN' ? t('expenses.mileage.measured.notChosen') : errorText(measure.why)
    }
    const { hasFerry, hasToll } = measure
    const distance = formatDistance({ metres: measure.metres }, unit, locale)
    const onTheWay = hasFerry ? (hasToll ? 'ferryAndToll' : 'ferry') : hasToll ? 'toll' : null
    return [
      t(`expenses.mileage.measured.${bothWays ? 'wayBack' : 'way'}`, { distance }),
      ...(onTheWay === null ? [] : [t(`expenses.mileage.measured.${onTheWay}`)]),
    ].join(' ')
  }

  const said = words()
  const isOther = measure?.is === 'known' && !measure.isUsed
  return (
    <div className={classNames(styles.quiet, styles.below, said === '' && styles.empty)}>
      <p role="status">{said}</p>
      {isOther && (
        <div className={styles.other}>
          {distance !== null && (
            <p>{t('expenses.mileage.measured.yours', { distance: formatDistance(distance, unit, locale) })}</p>
          )}
          <Button variant="secondary" onClick={onTake}>
            {t('expenses.mileage.measured.take')}
          </Button>
        </div>
      )}
    </div>
  )
}
