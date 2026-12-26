import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react'
import { useErrorText } from '../../../api/errors.ts'
import { FormField, VisuallyHidden } from '../../../components/index.ts'
import type { FoundPlace } from '../../../expenses/maps/mapsRoutes.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './PlaceField.module.css'
import { NOT_FOUND, type Place } from './useDistance.ts'
import { usePlaces } from './usePlaces.ts'

/** Below this, a text can mean any address. */
const ENOUGH = 3

type PlaceFieldProps = {
  label: string
  error: string | undefined
  place: Place
  onChange: (place: Place) => void
  /** The person has come to the field, or left it. */
  onFocused: (isFocused: boolean) => void
}

/**
 * Where a trip starts or ends: a field that proposes addresses for what is typed, and the places of the last trips while
 * it is empty. It is the editable combobox with a list of the WAI-ARIA practices: nothing is chosen for the person, and
 * what they typed stays when they choose nothing. https://www.w3.org/WAI/ARIA/apg/patterns/combobox/
 */
export function PlaceField({ label, error, place, onChange, onFocused }: PlaceFieldProps) {
  const { t } = useTranslation()
  const errorText = useErrorText('trip')
  const id = useId()
  const list = useRef<HTMLDivElement>(null)
  const [isOpen, setOpen] = useState(false)
  const [active, setActive] = useState(-1)

  const typed = place.text.trim()
  const asked = isOpen && place.chosen === null && (typed === '' || typed.length >= ENOUGH) ? typed : null
  const { places, code } = usePlaces(asked)
  const isNothing = places?.length === 0 && typed !== ''
  const options = places ?? []
  const isListed = options.length > 0
  const message = isNothing ? t('expenses.mileage.places.none') : code === null ? null : errorText(code)

  const problem = isNothing ? NOT_FOUND : code
  useEffect(() => {
    // An empty field without a list is as it was before anything was proposed.
    if (problem !== null && typed !== '' && problem !== place.problem) onChange({ ...place, problem })
  }, [problem, typed, place, onChange])

  // biome-ignore lint/correctness/useExhaustiveDependencies: other places have no choice yet
  useEffect(() => setActive(-1), [places])
  useEffect(() => {
    if (active >= 0) list.current?.children[active]?.scrollIntoView?.({ block: 'nearest' })
  }, [active])

  function close() {
    setOpen(false)
    setActive(-1)
  }

  function choose({ place: chosen, text }: FoundPlace) {
    onChange({ text, chosen, problem: null })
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
    } else if (key === 'Enter' && asked !== null && (isListed || typed !== '')) {
      // While addresses are proposed, it answers them and never sends the trip.
      event.preventDefault()
      if (chosen) choose(chosen)
      else if (isListed || message !== null) close()
    } else if (key === 'Escape' && asked !== null) {
      event.preventDefault()
      close()
    } else if (key === 'Tab' && chosen) choose(chosen)
    else if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) setActive(-1)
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
            aria-activedescendant={active >= 0 && isListed ? optionId(active) : undefined}
            autoComplete="off"
            className={styles.input}
            value={place.text}
            maxLength={200}
            onChange={({ target }) => {
              setOpen(true)
              onChange({ text: target.value, chosen: null, problem: null })
            }}
            onFocus={() => {
              setOpen(typed === '')
              onFocused(true)
            }}
            onBlur={() => {
              close()
              onFocused(false)
            }}
            onKeyDown={onKeyDown}
          />
          {(isListed || message !== null) && (
            <div className={styles.popup}>
              {message !== null && (
                // Said below, where a screen reader hears it.
                <p aria-hidden="true">{message}</p>
              )}
              {isListed && (
                <div
                  ref={list}
                  id={`${id}-list`}
                  role="listbox"
                  aria-label={t(`expenses.mileage.places.${typed === '' ? 'last' : 'found'}`)}
                >
                  {options.map((option, index) => (
                    // The keyboard moves through them in the field, which keeps the focus.
                    // biome-ignore lint/a11y/useKeyWithClickEvents: see above
                    <div
                      key={option.place}
                      id={optionId(index)}
                      role="option"
                      aria-selected={index === active}
                      tabIndex={-1}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => choose(option)}
                    >
                      <strong>{option.name}</strong>
                      {option.detail && <span>{option.detail}</span>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          <VisuallyHidden>
            <span role="status">
              {message ?? (isListed ? t('expenses.mileage.places.count', { count: options.length }) : '')}
            </span>
          </VisuallyHidden>
        </div>
      )}
    </FormField>
  )
}
