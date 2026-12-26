import type { ComponentProps } from 'react'
import { ChevronDownIcon } from '../../icons/index.ts'
import { type FieldProps, FormField } from '../FormField/FormField.tsx'
import styles from './Select.module.css'

type SelectProps = FieldProps &
  Omit<ComponentProps<'select'>, 'id' | 'aria-describedby' | 'aria-invalid' | 'multiple' | 'size'>

/**
 * A labelled choice of one option among a few, given as `<option>` elements. It is the select of the browser, so it
 * opens the picker that each device provides.
 */
export function Select({ label, hint, error, optional, hideLabel, className, children, ...select }: SelectProps) {
  return (
    <FormField label={label} hint={hint} error={error} optional={optional} hideLabel={hideLabel} className={className}>
      {(control) => (
        <div className={styles.wrap}>
          <select {...select} {...control} className={styles.select}>
            {children}
          </select>
          <ChevronDownIcon className={styles.arrow} />
        </div>
      )}
    </FormField>
  )
}
