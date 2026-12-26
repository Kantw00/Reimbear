import type { ComponentProps } from 'react'
import { type FieldProps, FormField } from '../FormField/FormField.tsx'
import styles from './TextField.module.css'

type TextFieldProps = FieldProps &
  Omit<ComponentProps<'input'>, 'id' | 'aria-describedby' | 'aria-invalid' | 'children'>

/** A labelled input for one line of text: a name, an email address, a search. */
export function TextField({
  label,
  hint,
  error,
  optional,
  hideLabel,
  className,
  type = 'text',
  ...input
}: TextFieldProps) {
  return (
    <FormField label={label} hint={hint} error={error} optional={optional} hideLabel={hideLabel} className={className}>
      {(control) => <input {...input} {...control} type={type} className={styles.input} />}
    </FormField>
  )
}
