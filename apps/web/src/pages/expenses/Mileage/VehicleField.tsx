import { Button, Select } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import type { Vehicle } from './trip.ts'
import styles from './VehicleField.module.css'

type VehicleFieldProps = {
  vehicles: readonly Vehicle[]
  /** The one that is chosen. There is none only while the person has no vehicle. */
  vehicle: Vehicle | undefined
  error: string | undefined
  onChoose: (id: string) => void
  /** Opens the dialog that adds a vehicle, or changes the one that is chosen. */
  onOpen: (dialog: 'add' | 'change') => void
}

/** The vehicle of the trip, with the way to those of the person. */
export function VehicleField({ vehicles, vehicle, error, onChoose, onOpen }: VehicleFieldProps) {
  const { t } = useTranslation()
  if (!vehicle) {
    return (
      <div className={styles.first}>
        <p>{t('expenses.mileage.vehicles.none')}</p>
        <Button variant="secondary" onClick={() => onOpen('add')} data-needed="">
          {t('expenses.mileage.vehicles.add')}
        </Button>
        {error && (
          <p role="alert" className={styles.needed}>
            {error}
          </p>
        )}
      </div>
    )
  }
  return (
    <div>
      <Select
        label={t('expenses.mileage.fields.vehicle')}
        value={vehicle.id}
        onChange={(event) => onChoose(event.target.value)}
      >
        {vehicles.map(({ id, name, registration }) => (
          <option key={id} value={id}>
            {name}, {registration}
          </option>
        ))}
      </Select>
      <div className={styles.garage}>
        <Button variant="quiet" onClick={() => onOpen('change')}>
          {t('expenses.mileage.vehicles.change')}
        </Button>
        <Button variant="quiet" onClick={() => onOpen('add')}>
          {t('expenses.mileage.vehicles.add')}
        </Button>
      </div>
    </div>
  )
}
