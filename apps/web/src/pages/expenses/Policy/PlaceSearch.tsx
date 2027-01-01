import { type KeyboardEvent, useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import { useErrorText } from '../../../api/errors.ts'
import { FormField, VisuallyHidden } from '../../../components/index.ts'
import { writeLimit } from '../../../expenses/limits.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { CloseIcon, SearchIcon } from '../../../icons/index.ts'
import { type Destination, destinationOf, keyOf } from './destination.ts'
import styles from './PlaceSearch.module.css'
import type { FoundPlaces } from './policyRoutes.ts'
import { useProposals } from './useProposals.ts'

type PlaceSearchProps = {
  /** The name of the place whose slip is out, or null for none. */
  chosen: string | null
  /** What was typed since a place was chosen, or null for nothing. Whoever changes the slip forgets it. */
  typed: string | null
  onType: (text: string) => void
  onChoose: (destination: Destination | null) => void
}

type Option = { destination: Destination; name: string; detail: string | null; night: number | null }

/**
 * Where somebody goes: a field that proposes the places while one types, as `PlaceField` of the page "Mileage" does with
 * addresses. Enter takes the first one, since nothing is saved here, and waits for it when the answer is on its way.
 */
export function PlaceSearch({ chosen, typed, onType, onChoose }: PlaceSearchProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText()
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [isOpen, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [isFirstWanted, setFirstWanted] = useState(false)

  const wanted = typed?.trim() ?? ''
  const { found, code, isCurrent } = useProposals(isOpen && wanted !== '' ? wanted : null)
  const isUnknown = isCurrent && found?.places.length === 0
  const options = found === null ? [] : isUnknown ? [elsewhereIn(found)] : found.places.map(optionOf)
  const isListed = options.length > 0
  const message = code === null ? null : errorText(code)

  // biome-ignore lint/correctness/useExhaustiveDependencies: other places have no choice yet
  useEffect(() => setActive(-1), [found])
  useEffect(() => {
    if (active >= 0) list.current?.children[active]?.scrollIntoView?.({ block: 'nearest' })
  }, [active])

  function optionOf(place: FoundPlaces['places'][number]): Option {
    const { city, countryName, region, night } = place
    const detail = city === null ? t('policy.page.search.country') : [region, countryName].filter(Boolean).join(', ')
    return { destination: destinationOf(place), name: city ?? countryName, detail, night }
  }
  function elsewhereIn({ elsewhere: night }: FoundPlaces): Option {
    return { destination: 'elsewhere', name: t('policy.page.elsewhere'), detail: null, night }
  }

  function close() {
    setOpen(false)
    setActive(-1)
    setFirstWanted(false)
  }

  function choose({ destination }: Option) {
    close()
    onChoose(destination)
  }

  const chooseFirst = useEffectEvent(() => {
    const [first] = options
    if (first) choose(first)
  })
  useEffect(() => {
    if (isFirstWanted && isCurrent) chooseFirst()
  }, [isFirstWanted, isCurrent])

  function onKeyDown(event: KeyboardEvent) {
    // Enter and the arrows belong to the keyboard of the person while it puts a sign together.
    if (event.nativeEvent.isComposing || !isOpen || wanted === '') return
    const { key } = event
    if ((key === 'ArrowDown' || key === 'ArrowUp') && isListed) {
      event.preventDefault()
      const next = key === 'ArrowDown' ? active + 1 : active < 0 ? options.length - 1 : active - 1
      setActive((next + options.length) % options.length)
    } else if (key === 'Enter') {
      event.preventDefault()
      const option = options[active]
      if (option) choose(option)
      else setFirstWanted(true)
    } else if (key === 'Escape') {
      event.preventDefault()
      close()
    }
  }

  const text = typed ?? chosen ?? ''
  const currency = found?.currency ?? ''
  const optionId = (index: number) => `${id}-option-${index}`
  return (
    <FormField label={t('policy.page.search.label')} className={styles.field}>
      {(control) => (
        <div className={styles.place}>
          <SearchIcon className={styles.glass} />
          <input
            {...control}
            ref={input}
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={isListed}
            aria-controls={isListed ? `${id}-list` : undefined}
            aria-activedescendant={isListed && active >= 0 ? optionId(active) : undefined}
            autoComplete="off"
            enterKeyHint="search"
            placeholder={t('policy.page.search.placeholder')}
            className={styles.input}
            value={text}
            maxLength={60}
            onChange={({ target }) => {
              onType(target.value)
              setOpen(true)
              setActive(-1)
              setFirstWanted(false)
            }}
            onFocus={({ target }) => {
              target.select()
              setOpen(true)
            }}
            onBlur={close}
            onKeyDown={onKeyDown}
          />
          {text !== '' && (
            <button
              type="button"
              className={styles.clear}
              aria-label={t('policy.page.search.clear')}
              onClick={() => {
                onChoose(null)
                input.current?.focus()
              }}
            >
              <CloseIcon />
            </button>
          )}
          {(isListed || message !== null) && (
            <div className={styles.popup}>
              {/* Said below, where a screen reader hears it. */}
              {message !== null && <p aria-hidden="true">{message}</p>}
              {isUnknown && <p>{t('policy.page.search.unknown', { typed: wanted })}</p>}
              {isListed && (
                <div ref={list} id={`${id}-list`} role="listbox" aria-label={t('policy.page.search.list')}>
                  {options.map((option, index) => (
                    // The keyboard moves through them in the field, which keeps the focus.
                    // biome-ignore lint/a11y/useKeyWithClickEvents: see above
                    <div
                      key={keyOf(option.destination)}
                      id={optionId(index)}
                      role="option"
                      aria-selected={index === active}
                      tabIndex={-1}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => choose(option)}
                    >
                      <span>
                        <strong>{option.name}</strong>
                        {option.detail && <small>{option.detail}</small>}
                      </span>{' '}
                      {option.night !== null && (
                        <span className={styles.night}>
                          {writeLimit(option.night, currency, locale)} <small>{t('policy.page.line.night')}</small>
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          <VisuallyHidden>
            <span role="status">
              {message ??
                (isUnknown
                  ? t('policy.page.search.unknownSaid')
                  : isListed
                    ? t('policy.page.search.count', { count: options.length })
                    : '')}
            </span>
          </VisuallyHidden>
        </div>
      )}
    </FormField>
  )
}
