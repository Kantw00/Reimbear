import { type FormEvent, useId, useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { Alert, Button, Dialog, Select } from '../../../components/index.ts'
import { AmountField } from '../../../expenses/index.ts'
import { writeLimit } from '../../../expenses/limits.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { countriesIn } from '../NewExpense/places.ts'
import { type City, CityField } from './CityField.tsx'
import styles from './PlacesDialogs.module.css'
import type { Overtaken, PlaceRow } from './placeRows.ts'
import type { FoundCity, HotelPlace } from './policyTypes.ts'

type Done = {
  onClose: () => void
  /** Reads the list again. */
  onChanged: () => Promise<void>
  /** Says what was done, once the list shows it. */
  onDone: (message: string) => void
}

type NewPlaceProps = Done & {
  currency: string
  /** The city that somebody searched for and did not find. */
  searched: string
  /** What the list of cities has for it. */
  found: FoundCity | null
}

/** Adds a city or a whole country with its amount for a night. */
export function NewPlace({ currency, searched, found, onClose, onChanged, onDone }: NewPlaceProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText('policy')
  const formId = useId()
  // A second try carries the same id, so that a lost answer never makes two places.
  const [id] = useState(() => crypto.randomUUID())
  const [isCountry, setCountryOnly] = useState(false)
  const [city, setCity] = useState<City>({ text: found?.city ?? searched, chosen: found })
  const [country, setCountry] = useState('')
  const [amount, setAmount] = useState<number | null>(null)
  const [isAsked, setAsked] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [isSaving, setSaving] = useState(false)

  const countries = countriesIn(locale)
  const typed = city.text.trim()
  const { chosen } = isCountry ? { chosen: null } : city
  const place = chosen
    ? { country: chosen.country, city: chosen.city, cityId: chosen.cityId }
    : { country, city: isCountry ? null : typed, cityId: null }
  const name = place.city ?? countries.find(({ code }) => code === country)?.name ?? ''
  const isCityMissing = place.city === ''

  async function save(event: FormEvent) {
    event.preventDefault()
    setAsked(true)
    setRefusal(null)
    if (isCityMissing || place.country === '' || amount === null) return
    setSaving(true)
    const { error } = await api.POST('/api/policy/places', { body: { id, ...place, amount } })
    if (error) {
      setSaving(false)
      return setRefusal(
        codeOf(error) === 'PLACE_EXISTS' ? t('policySettings.places.there', { name }) : errorText(codeOf(error)),
      )
    }
    await onChanged()
    onDone(t('policySettings.places.added', { name, amount: writeLimit(amount, currency, locale) }))
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('policySettings.places.add')}
      description={t('policySettings.places.addText')}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('configure.parts.cancel')}
          </Button>
          <Button type="submit" form={formId} loading={isSaving}>
            {t('policySettings.places.addThis')}
          </Button>
        </>
      }
    >
      <form id={formId} className={styles.form} noValidate onSubmit={(event) => void save(event)}>
        {refusal && <Alert kind="danger">{refusal}</Alert>}
        <fieldset className={styles.kinds}>
          <legend>{t('policySettings.places.what')}</legend>
          <div>
            <label>
              <input type="radio" name="kind" checked={!isCountry} onChange={() => setCountryOnly(false)} />
              {t('policySettings.places.aCity')}
            </label>
            <label>
              <input type="radio" name="kind" checked={isCountry} onChange={() => setCountryOnly(true)} />
              {t('policySettings.places.aCountry')}
            </label>
          </div>
        </fieldset>
        {!isCountry && (
          <CityField
            label={t('policySettings.city.label')}
            city={city}
            error={isAsked && isCityMissing ? t('policySettings.city.enter') : undefined}
            onChange={setCity}
          />
        )}
        {chosen && <p className={styles.found}>{[chosen.region, chosen.countryName].filter(Boolean).join(', ')}</p>}
        {/* A city of the list brings its country with it. */}
        {(isCountry || (chosen === null && typed !== '')) && (
          <Select
            label={t('policySettings.country')}
            hint={isCountry ? undefined : t('policySettings.places.typed')}
            value={country}
            error={isAsked && country === '' ? t('policySettings.countryMissing') : undefined}
            onChange={(event) => setCountry(event.target.value)}
          >
            <option value="">{t('policySettings.chooseCountry')}</option>
            {countries.map((one) => (
              <option key={one.code} value={one.code}>
                {one.name}
              </option>
            ))}
          </Select>
        )}
        <NightField currency={currency} value={amount} isAsked={isAsked} onChange={setAmount} />
      </form>
    </Dialog>
  )
}

type NightFieldProps = {
  currency: string
  value: number | null
  isAsked: boolean
  onChange: (amount: number | null) => void
}

function NightField({ currency, value, isAsked, onChange }: NightFieldProps) {
  const { t } = useTranslation()
  return (
    <AmountField
      label={t('policySettings.places.nightIn', { currency })}
      hint={t('policySettings.places.nightHint')}
      currency={currency}
      value={value}
      error={isAsked && value === null ? t('policySettings.wrong.amount') : undefined}
      onChange={onChange}
    />
  )
}

/** A line of the list, with the cities of a region that somebody else changed while the dialog was open. */
type CurrentRow = PlaceRow & { overtaken: readonly Overtaken[] }

/** So many names say enough of a region with two hundred cities. */
const MOST_NAMED = 5

/** Names what somebody else changed in a region meanwhile. It is left out of what the dialog does next. */
function useOvertakenText(currency: string) {
  const { t } = useTranslation()
  const locale = useLocale()
  return (overtaken: readonly Overtaken[]): string => {
    const names = overtaken
      .slice(0, MOST_NAMED)
      .map(({ name, amount }) =>
        amount === null
          ? t('policySettings.places.overtakenGone', { name })
          : `${name} (${writeLimit(amount, currency, locale)})`,
      )
    const more = overtaken.length - names.length
    return t('policySettings.places.overtaken', {
      names: new Intl.ListFormat(locale, { type: 'conjunction' }).format([
        ...names,
        ...(more > 0 ? [t('policySettings.places.overtakenMore', { count: more })] : []),
      ]),
    })
  }
}

type AmountDialogProps = Done & {
  currency: string
  /** A line of the list, or everywhere else: its place, and null while it has no amount. */
  of: CurrentRow | { elsewhere: HotelPlace | null }
}

/** Changes the amount of a place, of every city of a region, or of everywhere else. */
export function AmountDialog({ currency, of, onClose, onChanged, onDone }: AmountDialogProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText('policy')
  const formId = useId()
  const [id] = useState(() => crypto.randomUUID())
  const isElsewhere = 'elsewhere' in of
  const places = isElsewhere ? (of.elsewhere ? [of.elsewhere] : []) : of.places
  const overtaken = isElsewhere ? [] : of.overtaken
  const overtakenText = useOvertakenText(currency)
  const before = places[0]?.amount ?? null
  const name = isElsewhere ? t('policySettings.places.elsewhere') : (of.city ?? of.country)
  const [amount, setAmount] = useState(before)
  const [isAsked, setAsked] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [isSaving, setSaving] = useState(false)
  const write = (value: number) => writeLimit(value, currency, locale)

  async function save(event: FormEvent) {
    event.preventDefault()
    setAsked(true)
    setRefusal(null)
    if (amount === null) return
    if (amount === before) return onClose()
    setSaving(true)
    const { error } = await send(amount)
    await onChanged()
    if (error) {
      setSaving(false)
      return setRefusal(codeOf(error))
    }
    onDone(t('policySettings.places.changed', { name, amount: write(amount) }))
  }

  /** The number that the person saw goes with the new one, so that nobody undoes what somebody else decided. */
  function send(amount: number): Promise<{ error?: unknown }> {
    const [place, ...others] = places
    if (place === undefined) {
      return api.POST('/api/policy/places', { body: { id, country: null, city: null, cityId: null, amount } })
    }
    if (others.length === 0) {
      const body = { amount, expectedAmount: place.amount }
      return api.PATCH('/api/policy/places/{id}', { params: { path: { id: place.id } }, body })
    }
    const list = places.map(({ country, city, cityId, amount: expectedAmount }) => ({
      ...{ country, city, cityId, amount, expectedAmount },
    }))
    return api.PUT('/api/policy/places', { body: { mode: 'replace', places: list } })
  }

  const isOvertaken = refusal === 'CHANGED_MEANWHILE' || refusal === 'PLACE_EXISTS'
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('policySettings.places.changeTitle', { name })}
      description={t(isElsewhere ? 'policySettings.places.elsewhereText' : 'policySettings.places.changeText')}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('configure.parts.cancel')}
          </Button>
          <Button type="submit" form={formId} loading={isSaving}>
            {t('policySettings.places.saveAmount')}
          </Button>
        </>
      }
    >
      <form id={formId} className={styles.form} noValidate onSubmit={(event) => void save(event)}>
        {refusal && (
          <Alert kind={isOvertaken ? 'warning' : 'danger'}>
            {isOvertaken && overtaken.length > 0
              ? overtakenText(overtaken)
              : isOvertaken
                ? t('configure.parts.changedMeanwhile', {
                    now: before === null ? t('policySettings.places.nothing') : write(before),
                    yours: amount === null ? '–' : write(amount),
                  })
                : errorText(refusal)}
          </Alert>
        )}
        <NightField currency={currency} value={amount} isAsked={isAsked} onChange={setAmount} />
      </form>
    </Dialog>
  )
}

type RemovalDialogProps = Done & { row: CurrentRow; currency: string; elsewhere: number | null }

export function RemovalDialog({ row, currency, elsewhere, onClose, onChanged, onDone }: RemovalDialogProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText('policy')
  const [refusal, setRefusal] = useState<string | null>(null)
  const [isSaving, setSaving] = useState(false)
  const overtakenText = useOvertakenText(currency)
  const name = row.city ?? row.country

  async function remove() {
    setRefusal(null)
    setSaving(true)
    const places = row.places.map(({ id, amount }) => ({ id, expectedAmount: amount }))
    const { error } = await api.POST('/api/policy/places/remove', { body: { places } })
    await onChanged()
    if (error) {
      setSaving(false)
      return setRefusal(codeOf(error))
    }
    onDone(t('policySettings.places.removed', { name }))
  }

  const instead =
    elsewhere === null
      ? t('policySettings.places.noneInstead')
      : t(`policySettings.places.${row.city === null ? 'elsewhereInstead' : 'countryInstead'}`, {
          amount: writeLimit(elsewhere, currency, locale),
        })
  return (
    <Dialog
      open
      onClose={onClose}
      busy={isSaving}
      title={t('policySettings.places.removeTitle', { name })}
      description={instead}
      actions={
        <>
          <Button variant="secondary" disabled={isSaving} onClick={onClose}>
            {t('configure.parts.cancel')}
          </Button>
          <Button variant="danger" loading={isSaving} onClick={() => void remove()}>
            {t('policySettings.places.removeThis')}
          </Button>
        </>
      }
    >
      {refusal && (
        <Alert kind="danger">
          {refusal === 'CHANGED_MEANWHILE' && row.overtaken.length > 0
            ? overtakenText(row.overtaken)
            : refusal === 'CHANGED_MEANWHILE'
              ? t('policySettings.places.changedSince', { amount: writeLimit(row.amount, currency, locale) })
              : errorText(refusal)}
        </Alert>
      )}
    </Dialog>
  )
}
