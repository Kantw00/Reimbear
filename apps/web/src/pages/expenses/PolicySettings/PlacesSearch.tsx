import { useRef } from 'react'
import { FormField } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { CloseIcon, SearchIcon } from '../../../icons/index.ts'
import styles from './PlacesSearch.module.css'

/** Filters the list. It looks like the search on the policy of the employee, and proposes nothing. */
export function PlacesSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  return (
    <FormField label={t('policySettings.places.search')}>
      {(control) => (
        <div className={styles.search}>
          <SearchIcon className={styles.glass} />
          <input
            {...control}
            ref={input}
            type="search"
            autoComplete="off"
            enterKeyHint="search"
            placeholder={t('policySettings.places.cityOrCountry')}
            maxLength={100}
            className={styles.input}
            value={value}
            onChange={({ target }) => onChange(target.value)}
          />
          {value !== '' && (
            <button
              type="button"
              className={styles.clear}
              aria-label={t('policySettings.places.clear')}
              onClick={() => {
                onChange('')
                input.current?.focus()
              }}
            >
              <CloseIcon size={20} />
            </button>
          )}
        </div>
      )}
    </FormField>
  )
}
