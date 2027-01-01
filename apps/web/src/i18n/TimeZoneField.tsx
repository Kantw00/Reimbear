import { isTimeZone, type TimeZone } from '@reimbear/core'
import { useEffect, useMemo, useState } from 'react'
import { Select } from '../components/Select/Select.tsx'
import { useLocale, useTranslation } from './index.ts'
import { allTimeZones, cityOf, zoneOfDevice } from './timeZones.ts'

type TimeZoneFieldProps = {
  label: string
  /** Null while none is chosen. */
  value: TimeZone | null
  onChange: (timeZone: TimeZone) => void
  error?: string | undefined
}

/** The choice of a time zone, by its city, with the day and the time that it is there now: a wrong one is then seen. */
export function TimeZoneField({ label, value, onChange, error }: TimeZoneFieldProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const now = useNow()
  const { device, all } = useMemo(() => {
    const nameOf = (zone: TimeZone) => {
      const found = cityOf(zone)
      return found === null ? zone : `${found.city} (${t(`timeZone.areas.${found.area}`)})`
    }
    // One city can have two names in the lists of the browsers. The name that the company has stays.
    const zones = new Map(allTimeZones().map((zone) => [nameOf(zone), zone]))
    if (value !== null) zones.set(nameOf(value), value)
    const { compare } = new Intl.Collator(locale)
    const ofDevice = zoneOfDevice(locale)
    const name = ofDevice && nameOf(ofDevice)
    return {
      device: name && { name, zone: zones.get(name) ?? ofDevice },
      all: [...zones].map(([name, zone]) => ({ name, zone })).sort((a, b) => compare(a.name, b.name)),
    }
  }, [t, locale, value])
  return (
    <Select
      label={label}
      hint={value === null ? undefined : t('timeZone.now', momentIn(value))}
      error={error}
      value={value ?? ''}
      onChange={({ target }) => isTimeZone(target.value) && onChange(target.value)}
    >
      {value === null && <option value="">{t('timeZone.choose')}</option>}
      {device && (
        <optgroup label={t('timeZone.device')}>
          <option value={device.zone}>{device.name}</option>
        </optgroup>
      )}
      <optgroup label={t('timeZone.all')}>
        {all.map(({ name, zone }) => (
          <option key={zone} value={zone}>
            {name}
          </option>
        ))}
      </optgroup>
    </Select>
  )

  function momentIn(timeZone: TimeZone) {
    const time = new Intl.DateTimeFormat(locale, { timeZone, hour: '2-digit', minute: '2-digit' })
    const day = new Intl.DateTimeFormat(locale, { timeZone, weekday: 'long', day: 'numeric', month: 'long' })
    return { time: time.format(now), day: day.format(now) }
  }
}

/** The moment, which goes on with each minute. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setTimeout(() => setNow(new Date()), 60_000 - (now.getTime() % 60_000))
    return () => clearTimeout(timer)
  }, [now])
  return now
}
