import type { ComponentProps } from 'react'
import { type FieldProps, FormField } from '../../../components/index.ts'
import styles from './TextArea.module.css'

type TextAreaProps = FieldProps &
  Omit<ComponentProps<'textarea'>, 'id' | 'aria-describedby' | 'aria-invalid' | 'children' | 'className'>

/** A labelled field for a few lines of text. */
export function TextArea({ label, hint, error, optional, hideLabel, className, ...rest }: TextAreaProps) {
  return (
    <FormField label={label} hint={hint} error={error} optional={optional} hideLabel={hideLabel} className={className}>
      {(control) => <textarea rows={2} {...rest} {...control} className={styles.area} />}
    </FormField>
  )
}
