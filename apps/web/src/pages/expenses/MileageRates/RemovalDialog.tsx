import { useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { Alert, Button, Dialog, useToast } from '../../../components/index.ts'
import { writeDay } from '../../../i18n/days.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import type { ListedRate } from '../configure/types.ts'
import { decisionOn, type Official, priceOf } from './rates.ts'
import { useRateWords } from './useRateWords.ts'

type RemovalDialogProps = {
  rate: ListedRate
  rates: readonly ListedRate[]
  official: Official
  currency: string
  today: string
  onClose: () => void
  /** Reads the rates again. */
  onChanged: () => Promise<void>
  onRemoved: () => Promise<void>
}

/**
 * Asks before a rate of the company goes, and says what counts in its place: an older one of its own, or the official.
 */
export function RemovalDialog({ rate, rates, official, currency, today, ...on }: RemovalDialogProps) {
  const { onClose, onChanged, onRemoved } = on
  const { t } = useTranslation()
  const locale = useLocale()
  const toast = useToast()
  const errorText = useErrorText()
  const { vehicleName, decisionWords } = useRateWords(currency)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [isRemoving, setRemoving] = useState(false)
  const vehicle = vehicleName(rate.vehicleKind)
  const others = rates.filter(({ id }) => id !== rate.id)
  const before = decisionOn(others, rate.vehicleKind, rate.fromDay)
  const day = writeDay(rate.fromDay, locale)
  const text = [
    t('configure.mileage.removal.text', {
      vehicle,
      day,
      after: decisionWords(before && priceOf(before), official),
      rate: decisionWords(priceOf(rate), official),
    }),
    rate.fromDay < today && t('configure.mileage.form.recalculated', { day }),
    t('configure.mileage.form.kept'),
  ]
    .filter(Boolean)
    .join(' ')

  async function remove() {
    setRemoving(true)
    setRefusal(null)
    const { perKm, perMile } = rate
    const query = perMile === undefined ? { expectedPerKm: perKm ?? 'official' } : { expectedPerMile: perMile }
    const params = { path: { id: rate.id }, query }
    const { error } = await api.DELETE('/api/mileage/rates/{id}', { params })
    // Gone already is what was asked for.
    if (error && codeOf(error) !== 'NOT_FOUND') {
      const code = codeOf(error)
      const isChanged = code === 'CHANGED_MEANWHILE'
      // The text above the buttons then says what would go now.
      if (isChanged) await onChanged()
      setRemoving(false)
      return setRefusal(isChanged ? t('configure.mileage.removal.changed') : errorText(code))
    }
    onClose()
    await onRemoved()
    toast.show({ kind: 'success', message: t('configure.mileage.removed', { vehicle }) })
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('configure.mileage.removal.title')}
      description={text}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('configure.parts.cancel')}
          </Button>
          <Button variant="danger" loading={isRemoving} onClick={() => void remove()}>
            {t('configure.mileage.removal.confirm')}
          </Button>
        </>
      }
    >
      {refusal && <Alert kind="danger">{refusal}</Alert>}
    </Dialog>
  )
}
