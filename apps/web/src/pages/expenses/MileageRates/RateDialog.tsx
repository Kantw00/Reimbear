import type { DistanceUnit } from '@reimbear/core'
import { type FormEvent, useId, useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { Alert, Button, Dialog, TextField, useToast } from '../../../components/index.ts'
import { DateField } from '../../../expenses/index.ts'
import { writeDay } from '../../../i18n/days.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import listStyles from '../configure/configure.module.css'
import { SureDialog } from '../configure/SureDialog.tsx'
import type { ListedRate, VehicleKind } from '../configure/types.ts'
import styles from './MileageRates.module.css'
import {
  decisionOn,
  decisionsAfter,
  farFrom,
  type Official,
  type OfficialRange,
  type Price,
  priceOf,
  readRate,
} from './rates.ts'
import { useRateWords } from './useRateWords.ts'

type RateDialogProps = {
  vehicle: VehicleKind
  /** Goes back to the official rate instead of setting one. */
  back: boolean
  /** The official rate is not the same for each vehicle of this kind. */
  hasClasses: boolean
  rates: readonly ListedRate[]
  official: Official
  range: OfficialRange | null
  currency: string
  /** What the company counts in: the amount is typed for it. */
  unit: DistanceUnit
  /** The country is known to have another rate from some distance of the year on, which an own one does not have. */
  hasSteps: boolean
  today: string
  isAdmin: boolean
  onClose: () => void
  /** Reads the rates again. */
  onChanged: () => Promise<void>
}

/**
 * Sets what the company pays from a day on, or goes back to the official rate, and says before it is saved what that
 * changes.
 */
export function RateDialog({
  vehicle,
  back,
  hasClasses,
  rates,
  official,
  range,
  currency,
  unit,
  hasSteps,
  today,
  isAdmin,
  onClose,
  onChanged,
}: RateDialogProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const toast = useToast()
  const errorText = useErrorText()
  const { vehicleName, officialWords, decisionWords } = useRateWords(currency)
  const formId = useId()
  const [text, setText] = useState('')
  const [from, setFrom] = useState<string | null>(today)
  const [isAsked, setAsked] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  /** Somebody else decided about the rate of that day since this was opened. */
  const [isOvertaken, setOvertaken] = useState(false)
  /** What a rate would do that is more likely a slip of the keyboard. */
  const [doubt, setDoubt] = useState<string | null>(null)
  const [isSaving, setSaving] = useState(false)

  const typed = readRate(text)
  const isReady = back || typed !== null
  // The server refuses a day that its database does not know, such as one of the year 26.
  const isPast = from !== null && !isAdmin && from < today
  const fromError =
    from === null || from < '1000' ? t('configure.mileage.form.fromMissing') : t('configure.mileage.form.past')
  const isDayWrong = from === null || from < '1000' || isPast

  const wanted: Price | null = back || typed === null ? null : { amount: typed, unit }
  const priceOn = (day: string) => {
    const decision = decisionOn(rates, vehicle, day)
    return decision ? priceOf(decision) : null
  }

  function save(event: FormEvent) {
    event.preventDefault()
    setAsked(true)
    setRefusal(null)
    setOvertaken(false)
    if (!isReady || from === null || isDayWrong) return
    const far = wanted === null ? null : farFrom(wanted, range)
    if (far === null) return void write()
    const day = writeDay(from, locale)
    const words = { rate: decisionWords(wanted, official), official: officialWords(official), day }
    setDoubt(t(`configure.mileage.form.far.${far}`, words))
  }

  async function write() {
    setDoubt(null)
    if (from === null) return
    setSaving(true)
    const seen = priceOn(from)
    const { error } = await api.PUT('/api/mileage/rates', {
      body: {
        ...{ vehicleKind: vehicle, fromDay: from },
        ...(wanted?.unit === 'mile' ? { perMile: wanted.amount } : { perKm: wanted?.amount ?? null }),
        ...(seen?.unit === 'mile' ? { expectedPerMile: seen.amount } : { expectedPerKm: seen?.amount ?? null }),
      },
    })
    if (error) {
      const code = codeOf(error)
      const isChanged = code === 'CHANGED_MEANWHILE'
      if (isChanged) await onChanged()
      setSaving(false)
      return isChanged ? setOvertaken(true) : setRefusal(errorText(code))
    }
    await onChanged()
    onClose()
    toast.show({
      kind: 'success',
      message: t(back ? 'configure.mileage.savedBack' : 'configure.mileage.saved', {
        day: writeDay(from, locale),
      }),
    })
  }

  function whatChanges(): string {
    if (!isReady || from === null || isDayWrong) return t(`configure.mileage.form.${back ? 'fillBack' : 'fill'}`)
    const [next] = decisionsAfter(rates, vehicle, from)
    return [
      t('configure.mileage.form.becomes', {
        day: writeDay(from, locale),
        rate: decisionWords(wanted, official),
        before: decisionWords(priceOn(from), official),
      }),
      next && t('configure.mileage.form.until', { day: writeDay(next.fromDay, locale) }),
      from < today && t('configure.mileage.form.recalculated', { day: writeDay(from, locale) }),
      t('configure.mileage.form.kept'),
      back && hasClasses && t('configure.mileage.form.classNeeded'),
    ]
      .filter(Boolean)
      .join(' ')
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t(`configure.mileage.form.${back ? 'titleBack' : 'title'}`, { vehicle: vehicleName(vehicle) })}
      {...(official.kind !== 'none' && {
        description: t('configure.mileage.insteadOf', { rate: officialWords(official) }),
      })}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('configure.parts.cancel')}
          </Button>
          <Button type="submit" form={formId} loading={isSaving}>
            {t(back ? 'configure.mileage.back' : 'configure.mileage.form.save')}
          </Button>
        </>
      }
    >
      <form id={formId} className={listStyles.form} onSubmit={save} noValidate>
        {refusal && <Alert kind="danger">{refusal}</Alert>}
        {isOvertaken && from !== null && (
          <Alert kind="warning">
            {t('configure.parts.changedMeanwhile', {
              now: decisionWords(priceOn(from), official),
              yours: decisionWords(wanted, official),
            })}
          </Alert>
        )}
        <div className={listStyles.pair}>
          {!back && (
            <TextField
              label={t(`configure.mileage.form.${unit === 'mile' ? 'amountByMile' : 'amount'}`, { currency })}
              inputMode="decimal"
              autoComplete="off"
              value={text}
              error={isAsked && typed === null ? t('configure.mileage.form.amountWrong') : undefined}
              onChange={(event) => setText(event.target.value)}
            />
          )}
          <DateField
            label={t('configure.mileage.form.from')}
            value={from}
            {...(!isAdmin && { min: today })}
            error={isAsked && isDayWrong ? fromError : undefined}
            onChange={(day) => {
              setFrom(day)
              setOvertaken(false)
            }}
          />
        </div>
        {hasSteps && <p className={listStyles.muted}>{t(`configure.mileage.steps.${unit}`)}</p>}
        <p role="status" className={styles.sentence}>
          {whatChanges()}
        </p>
      </form>
      {doubt !== null && <SureDialog text={doubt} onConfirm={() => void write()} onClose={() => setDoubt(null)} />}
    </Dialog>
  )
}
