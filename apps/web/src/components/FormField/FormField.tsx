import type { ReactNode } from 'react'
import { useTranslation } from '../../i18n/index.ts'
import { classNames } from '../classNames.ts'
import { FieldError } from './FieldError.tsx'
import styles from './FormField.module.css'
import { type ControlProps, useFieldIds } from './useFieldIds.ts'

/** What every field takes besides its control. */
export type FieldProps = {
  label: string
  /** Help that a person needs before they answer, shown between the label and the control. */
  hint?: string | undefined
  /** What is wrong and what to do, shown under the control and announced when it appears. */
  error?: string | undefined
  /** Adds "(optional)" to the label. Fields are required unless they say so. */
  optional?: boolean | undefined
  /** Keeps the label for screen readers only, for a control whose place already says what it is. */
  hideLabel?: boolean | undefined
  className?: string | undefined
}

type FormFieldProps = FieldProps & {
  /** Draws the control. Spread what it receives onto the control to tie it to the label, the hint and the error. */
  children: (control: ControlProps) => ReactNode
}

/** A label, a hint and an error around any control. TextField, Select and the other fields are built on it. */
export function FormField({
  label,
  hint,
  error,
  optional = false,
  hideLabel = false,
  className,
  children,
}: FormFieldProps) {
  const { t } = useTranslation()
  const { control, hintId, errorId } = useFieldIds(hint, error)
  return (
    <div className={classNames(styles.field, className)}>
      <label htmlFor={control.id} className={hideLabel ? styles.hiddenLabel : styles.label}>
        {label}
        {optional && <span className={styles.optional}> {t('common.optional')}</span>}
      </label>
      {hint && (
        <p id={hintId} className={styles.hint}>
          {hint}
        </p>
      )}
      {children(control)}
      <FieldError id={errorId}>{error}</FieldError>
    </div>
  )
}
