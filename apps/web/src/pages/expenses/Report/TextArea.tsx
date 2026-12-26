import type { ComponentProps } from 'react'
import { type FieldProps, FormField } from '../../../components/index.ts'
import styles from './TextArea.module.css'

type TextAreaProps = FieldProps &
  Omit<ComponentProps<'textarea'>, 'id' | 'aria-describedby' | 'aria-invalid' | 'children'>

/** A labelled field for a few sentences: a comment, a reason. */
export function TextArea({ label, hint, error, optional, hideLabel, className, rows = 3, ...rest }: TextAreaProps) {
  return (
    <FormField label={label} hint={hint} error={error} optional={optional} hideLabel={hideLabel} className={className}>
      {(control) => <textarea {...rest} {...control} rows={rows} className={styles.area} />}
    </FormField>
  )
}
