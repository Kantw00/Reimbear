import type { ComponentProps } from 'react'
import { type FieldProps, FormField } from '../../../components/index.ts'
import styles from './TextArea.module.css'

type TextAreaProps = FieldProps & Pick<ComponentProps<'textarea'>, 'ref' | 'value' | 'onChange' | 'rows' | 'maxLength'>

/** A labelled field for a few sentences: a comment, a reason. */
export function TextArea({ ref, rows = 3, value, onChange, maxLength, ...field }: TextAreaProps) {
  return (
    <FormField {...field}>
      {(control) => (
        <textarea
          {...control}
          ref={ref}
          rows={rows}
          value={value}
          maxLength={maxLength}
          onChange={onChange}
          className={styles.area}
        />
      )}
    </FormField>
  )
}
