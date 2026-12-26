import { type SubmitEvent, useId, useState } from 'react'
import { flushSync } from 'react-dom'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { Alert, Button, Checkbox, Dialog, Select, TextField, useToast } from '../../../components/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import type { Option, Vehicle, VehicleKind } from './trip.ts'
import styles from './VehicleDialog.module.css'
import { classesOf } from './vehicles.ts'
import { classWords } from './words.ts'

const KINDS: readonly VehicleKind[] = ['car', 'motorcycle', 'moped', 'bicycle']

type VehicleDialogProps = {
  /** The vehicle to change, or null for a new one. */
  vehicle: Vehicle | null
  /** What the country and the company pay by on the day of the trip. */
  options: readonly Option[]
  onClose: () => void
  /** The vehicle as the server has it now, removed or not. */
  onSaved: (vehicle: Vehicle) => void
}

/** Adds, changes or removes a vehicle. The kind of one that exists does not change: it would be another vehicle. */
export function VehicleDialog({ vehicle, options, onClose, onSaved }: VehicleDialogProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText()
  const toast = useToast()
  const formId = useId()
  const [id] = useState(() => vehicle?.id ?? crypto.randomUUID())
  const [kind, setKind] = useState<VehicleKind>(vehicle?.kind ?? 'car')
  const [optionId, setOptionId] = useState(vehicle?.optionId ?? '')
  const [name, setName] = useState(vehicle?.name ?? '')
  const [registration, setRegistration] = useState(vehicle?.registration ?? '')
  const [electric, setElectric] = useState(vehicle?.electric ?? false)
  const [isChecked, setChecked] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [busy, setBusy] = useState<'save' | 'remove' | null>(null)

  const classes = classesOf(options, kind)
  const chosen = classes.some((option) => option.id === optionId) ? optionId : ''
  const needed = (isMissing: boolean, words: string) => (isChecked && isMissing ? words : undefined)

  async function change(request: Promise<{ data?: Vehicle; error?: unknown }>, doing: 'save' | 'remove') {
    setBusy(doing)
    setRefusal(null)
    const { data, error } = await request
    setBusy(null)
    if (!data) return setRefusal(codeOf(error))
    const said = doing === 'save' ? 'saved' : 'removed'
    toast.show({
      kind: 'success',
      title: t(`expenses.mileage.vehicles.${said}`),
      message: t(`expenses.mileage.vehicles.${said}Text`, { name: data.name }),
    })
    onSaved(data)
  }

  function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    // The fields say what they lack before the first of them takes the focus.
    flushSync(() => setChecked(true))
    const isIncomplete = name.trim() === '' || registration.trim() === '' || (classes.length > 0 && chosen === '')
    if (isIncomplete) {
      event.currentTarget.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
      return
    }
    // Without a choice of classes, what the vehicle has stays: a rate of the company can hide those of the country.
    const values = { name, registration, electric, ...(classes.length > 0 && { optionId: chosen }) }
    const request = vehicle
      ? api.PATCH('/api/vehicles/{id}', { params: { path: { id } }, body: values })
      : api.POST('/api/vehicles', { body: { id, kind, ...values } })
    void change(request, 'save')
  }

  function remove() {
    void change(api.PATCH('/api/vehicles/{id}', { params: { path: { id } }, body: { archived: true } }), 'remove')
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t(`expenses.mileage.vehicles.${vehicle ? 'change' : 'add'}`)}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('expenses.mileage.vehicles.cancel')}
          </Button>
          <Button type="submit" form={formId} loading={busy === 'save'}>
            {t('expenses.mileage.vehicles.save')}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate className={styles.fields} onSubmit={save}>
        {!vehicle && (
          <Select
            label={t('expenses.mileage.vehicles.kind')}
            value={kind}
            onChange={(event) => setKind(event.target.value as VehicleKind)}
          >
            {KINDS.map((one) => (
              <option key={one} value={one}>
                {t(`expenses.mileage.vehicles.kinds.${one}`)}
              </option>
            ))}
          </Select>
        )}
        {classes.length > 0 && (
          <Select
            label={t('expenses.mileage.vehicles.class')}
            hint={t('expenses.mileage.vehicles.classHint')}
            error={needed(chosen === '', t('expenses.mileage.vehicles.classNeeded'))}
            value={chosen}
            onChange={(event) => setOptionId(event.target.value)}
          >
            <option value="">{t('expenses.mileage.vehicles.chooseClass')}</option>
            {classes.map((option) => (
              <option key={option.id} value={option.id ?? ''}>
                {classWords(t, locale, option) || t(`expenses.mileage.vehicles.kinds.${kind}`)}
              </option>
            ))}
          </Select>
        )}
        <TextField
          label={t('expenses.mileage.vehicles.name')}
          hint={t('expenses.mileage.vehicles.nameHint')}
          error={needed(name.trim() === '', t('expenses.mileage.vehicles.nameNeeded'))}
          value={name}
          maxLength={100}
          onChange={(event) => setName(event.target.value)}
        />
        <TextField
          label={t('expenses.mileage.vehicles.registration')}
          hint={kind === 'bicycle' ? t('expenses.mileage.vehicles.registrationHint') : undefined}
          error={needed(registration.trim() === '', t('expenses.mileage.vehicles.registrationNeeded'))}
          value={registration}
          maxLength={20}
          autoComplete="off"
          onChange={(event) => setRegistration(event.target.value)}
        />
        {kind !== 'bicycle' && (
          <Checkbox
            label={t('expenses.mileage.vehicles.electric')}
            checked={electric}
            onChange={(event) => setElectric(event.target.checked)}
          />
        )}
        {refusal !== null && (
          <Alert kind="danger" title={t('expenses.mileage.refused.vehicle')}>
            {errorText(refusal)}
          </Alert>
        )}
        {vehicle && (
          <div>
            <Button variant="quiet" loading={busy === 'remove'} onClick={remove}>
              {t('expenses.mileage.vehicles.remove')}
            </Button>
          </div>
        )}
      </form>
    </Dialog>
  )
}
