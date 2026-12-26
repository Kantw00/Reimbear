import { type ComponentProps, useState } from 'react'
import { useTranslation } from '../../i18n/index.ts'
import { HideIcon, ShowIcon } from '../../icons/index.ts'
import { type FieldProps, FormField } from '../FormField/FormField.tsx'
import styles from './PasswordField.module.css'

type PasswordFieldProps = FieldProps &
  Omit<ComponentProps<'input'>, 'id' | 'aria-describedby' | 'aria-invalid' | 'children' | 'type' | 'autoComplete'> & {
    /** Tells a password manager whether to fill the saved password or to offer a new one. */
    autoComplete?: 'current-password' | 'new-password'
  }

/** A password input with a button that shows what was typed, so that a person can check it before they send it. */
export function PasswordField({
  label,
  hint,
  error,
  optional,
  hideLabel,
  className,
  autoComplete = 'current-password',
  disabled,
  ...input
}: PasswordFieldProps) {
  const { t } = useTranslation()
  const [shown, setShown] = useState(false)
  return (
    <FormField label={label} hint={hint} error={error} optional={optional} hideLabel={hideLabel} className={className}>
      {(control) => (
        <div className={styles.wrap}>
          <input
            {...input}
            {...control}
            type={shown ? 'text' : 'password'}
            autoComplete={autoComplete}
            autoCapitalize="none"
            spellCheck={false}
            disabled={disabled}
            className={styles.input}
          />
          <button
            type="button"
            className={styles.toggle}
            aria-label={t(shown ? 'password.hide' : 'password.show')}
            disabled={disabled}
            onClick={() => setShown((current) => !current)}
          >
            {shown ? <HideIcon /> : <ShowIcon />}
          </button>
        </div>
      )}
    </FormField>
  )
}
