import type { ComponentProps, ReactNode } from 'react'
import { ApproveIcon } from '../../icons/index.ts'
import { classNames } from '../classNames.ts'
import { FieldError } from '../FormField/FieldError.tsx'
import { useFieldIds } from '../FormField/useFieldIds.ts'
import styles from './Checkbox.module.css'

type CheckboxProps = Omit<ComponentProps<'input'>, 'id' | 'type' | 'aria-describedby' | 'aria-invalid' | 'children'> & {
  /** What ticking the box means. It can hold a link. */
  label: ReactNode
  hint?: string | undefined
  /** What is wrong and what to do, announced when it appears. */
  error?: string | undefined
}

/** A box to tick, with its label beside it. A press on the label ticks the box too. */
export function Checkbox({ label, hint, error, className, ...input }: CheckboxProps) {
  const { control, hintId, errorId } = useFieldIds(hint, error)
  return (
    <div className={classNames(styles.field, className)}>
      <label className={styles.row}>
        <span className={styles.box}>
          <input {...input} {...control} type="checkbox" className={styles.input} />
          <ApproveIcon className={styles.tick} />
        </span>
        <span>{label}</span>
      </label>
      {hint && (
        <p id={hintId} className={styles.hint}>
          {hint}
        </p>
      )}
      <FieldError id={errorId}>{error}</FieldError>
    </div>
  )
}
