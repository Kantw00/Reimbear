import { FormField } from '../components/FormField/FormField.tsx'
import { LANGUAGES, type Language } from './index.ts'
import styles from './LanguageSwitch.module.css'
import { LanguageMenu } from './LanguageSwitch.tsx'

type LanguageFieldProps = {
  label: string
  value: Language
  onChange: (language: Language) => void
}

/** The choice of a language in a form, such as the one of a company. The form holds the value: nothing else changes. */
export function LanguageField({ label, value, onChange }: LanguageFieldProps) {
  return (
    <FormField label={label}>
      {({ id }) => (
        <LanguageMenu
          id={id}
          className={styles.field}
          label={`${label} ${LANGUAGES[value]}`}
          value={value}
          onChange={onChange}
        />
      )}
    </FormField>
  )
}
