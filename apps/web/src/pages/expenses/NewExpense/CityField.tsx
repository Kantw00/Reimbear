import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react'
import { FormField, VisuallyHidden } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import type { FoundPlace } from '../Policy/policyRoutes.ts'
import { useProposals } from '../Policy/useProposals.ts'
import styles from './CityField.module.css'
import { CITY_LENGTH } from './form.ts'

/** A city as the form holds it. One that was typed has no number. */
export type City = { name: string; id: number | null }
type FoundCity = FoundPlace & { city: string }

type CityFieldProps = {
  label: string
  city: City
  onChange: (city: City) => void
  error: string | undefined
  /** It stands at the end of a line: its list opens towards the start. */
  isAtEnd?: boolean
}

const isCity = (place: FoundPlace): place is FoundCity => place.city !== null

/**
 * A city: the field proposes those of the list while one types, in the language of the person, as `PlaceField` of the page
 * "Mileage" does with addresses. Nothing is chosen for the person, and a city that the list does not know stays as typed.
 */
export function CityField({ label, city, onChange, error, isAtEnd = false }: CityFieldProps) {
  const { t } = useTranslation()
  const id = useId()
  const list = useRef<HTMLDivElement>(null)
  const [isOpen, setOpen] = useState(false)
  const [active, setActive] = useState(-1)

  const wanted = isOpen && city.id === null ? city.name.trim() : ''
  // Without the search, the city can still be typed: a list that cannot be read is no error here.
  const { found, isCurrent } = useProposals(wanted === '' ? null : wanted)
  const options = found?.places.filter(isCity) ?? []
  const isListed = options.length > 0
  const isNothing = isCurrent && !isListed

  // biome-ignore lint/correctness/useExhaustiveDependencies: other cities have no choice yet
  useEffect(() => setActive(-1), [found])
  useEffect(() => {
    if (active >= 0) list.current?.children[active]?.scrollIntoView?.({ block: 'nearest' })
  }, [active])

  function close() {
    setOpen(false)
    setActive(-1)
  }

  function choose({ city: name, cityId }: FoundCity) {
    onChange({ name, id: cityId })
    close()
  }

  function onKeyDown(event: KeyboardEvent) {
    // Enter and the arrows belong to the keyboard of the person while it puts a sign together.
    if (event.nativeEvent.isComposing) return
    const { key } = event
    const option = options[active]
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      if (!isListed) return setOpen(true)
      event.preventDefault()
      const next = key === 'ArrowDown' ? active + 1 : active < 0 ? options.length - 1 : active - 1
      setActive((next + options.length) % options.length)
    } else if (key === 'Enter' && wanted !== '') {
      // While cities are proposed, it answers them and never sends the expense.
      event.preventDefault()
      if (option) choose(option)
      else close()
    } else if (key === 'Escape' && wanted !== '') {
      event.preventDefault()
      close()
    } else if (key === 'Tab' && option) choose(option)
  }

  const optionId = (index: number) => `${id}-option-${index}`
  return (
    <FormField label={label} error={error}>
      {(control) => (
        <div className={styles.place}>
          <input
            {...control}
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={isListed}
            aria-controls={isListed ? `${id}-list` : undefined}
            aria-activedescendant={isListed && active >= 0 ? optionId(active) : undefined}
            autoComplete="off"
            className={styles.input}
            value={city.name}
            maxLength={CITY_LENGTH}
            onChange={({ target }) => {
              setOpen(true)
              onChange({ name: target.value, id: null })
            }}
            onBlur={close}
            onKeyDown={onKeyDown}
          />
          {(isListed || isNothing) && (
            <div className={styles.popup} data-end={isAtEnd || undefined}>
              {/* Said below, where a screen reader hears it. */}
              {isNothing && <p aria-hidden="true">{t('policy.form.cities.none')}</p>}
              {isListed && (
                <div ref={list} id={`${id}-list`} role="listbox" aria-label={t('policy.form.cities.list')}>
                  {options.map((option, index) => (
                    // The keyboard moves through them in the field, which keeps the focus.
                    // biome-ignore lint/a11y/useKeyWithClickEvents: see above
                    <div
                      key={option.cityId ?? `${option.country} ${option.city}`}
                      id={optionId(index)}
                      role="option"
                      aria-selected={index === active}
                      tabIndex={-1}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => choose(option)}
                    >
                      <strong>{option.city}</strong>{' '}
                      <small>{[option.region, option.countryName].filter(Boolean).join(', ')}</small>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          <VisuallyHidden>
            <span role="status">
              {isNothing
                ? t('policy.form.cities.none')
                : isListed
                  ? t('policy.form.cities.count', { count: options.length })
                  : ''}
            </span>
          </VisuallyHidden>
        </div>
      )}
    </FormField>
  )
}
