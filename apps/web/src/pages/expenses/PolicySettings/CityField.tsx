import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react'
import { useErrorText } from '../../../api/errors.ts'
import { FormField, VisuallyHidden } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from '../Mileage/PlaceField.module.css'
import type { FoundCity } from './policyTypes.ts'
import { useCities } from './useCities.ts'

/** A city as it stands in the field: what was typed, and the one of the list that was chosen for it. */
export type City = { text: string; chosen: FoundCity | null }

type CityFieldProps = {
  label: string
  hint?: string
  error?: string | undefined
  city: City
  onChange: (city: City) => void
}

const keyOf = ({ cityId, country, city }: FoundCity) => String(cityId ?? `${country} ${city}`)

/**
 * A field that proposes the cities of the world for what is typed. It is the editable combobox with a list of the
 * WAI-ARIA practices, as the field for the places of a trip: nothing is chosen for the person, and what they typed stays
 * when they choose nothing. https://www.w3.org/WAI/ARIA/apg/patterns/combobox/
 */
export function CityField({ label, hint, error, city, onChange }: CityFieldProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const id = useId()
  const list = useRef<HTMLDivElement>(null)
  const [isOpen, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const typed = city.text.trim()
  const asked = isOpen && city.chosen === null && typed !== '' ? typed : null
  const { cities, code } = useCities(asked)
  const options = asked === null ? [] : (cities ?? [])
  const isListed = options.length > 0
  const isNothing = asked !== null && cities?.length === 0
  const message = isNothing ? t('policySettings.city.none') : code === null ? null : errorText(code)

  // biome-ignore lint/correctness/useExhaustiveDependencies: other cities have no choice yet
  useEffect(() => setActive(-1), [cities])
  useEffect(() => {
    if (active >= 0) list.current?.children[active]?.scrollIntoView?.({ block: 'nearest' })
  }, [active])

  function close() {
    setOpen(false)
    setActive(-1)
  }
  function choose(chosen: FoundCity) {
    onChange({ text: chosen.city ?? '', chosen })
    close()
  }

  function onKeyDown(event: KeyboardEvent) {
    // Enter and the arrows belong to the keyboard of the person while it puts a sign together.
    if (event.nativeEvent.isComposing) return
    const { key } = event
    const chosen = options[active]
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      event.preventDefault()
      setOpen(true)
      if (!isListed) return
      const next = key === 'ArrowDown' ? active + 1 : active < 0 ? options.length - 1 : active - 1
      setActive((next + options.length) % options.length)
    } else if (key === 'Enter' && asked !== null) {
      // While cities are proposed, it answers them and never saves the form.
      event.preventDefault()
      if (chosen) choose(chosen)
      else close()
    } else if (key === 'Escape' && (isListed || message !== null)) {
      // The dialog around the field stays open.
      event.preventDefault()
      event.stopPropagation()
      close()
    } else if (key === 'Tab' && chosen) choose(chosen)
    else if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) setActive(-1)
  }

  const optionId = (index: number) => `${id}-option-${index}`
  return (
    <FormField label={label} hint={hint} error={error}>
      {(control) => (
        <div className={styles.place}>
          <input
            {...control}
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={isListed}
            aria-controls={isListed ? `${id}-list` : undefined}
            aria-activedescendant={active >= 0 && isListed ? optionId(active) : undefined}
            autoComplete="off"
            className={styles.input}
            value={city.text}
            maxLength={100}
            onChange={({ target }) => {
              setOpen(true)
              onChange({ text: target.value, chosen: null })
            }}
            onFocus={() => setOpen(true)}
            onBlur={close}
            onKeyDown={onKeyDown}
          />
          {(isListed || message !== null) && (
            <div className={styles.popup}>
              {/* Said below, where a screen reader hears it. */}
              {message !== null && <p aria-hidden="true">{message}</p>}
              {isListed && (
                <div ref={list} id={`${id}-list`} role="listbox" aria-label={t('policySettings.city.found')}>
                  {options.map((option, index) => (
                    // The keyboard moves through them in the field, which keeps the focus.
                    // biome-ignore lint/a11y/useKeyWithClickEvents: see above
                    <div
                      key={keyOf(option)}
                      id={optionId(index)}
                      role="option"
                      aria-selected={index === active}
                      tabIndex={-1}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => choose(option)}
                    >
                      <strong>{option.city}</strong>
                      <span>{[option.region, option.countryName].filter(Boolean).join(', ')}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          <VisuallyHidden>
            <span role="status">
              {message ?? (isListed ? t('policySettings.city.count', { count: options.length }) : '')}
            </span>
          </VisuallyHidden>
        </div>
      )}
    </FormField>
  )
}
