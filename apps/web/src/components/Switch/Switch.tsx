import type { ComponentProps } from 'react'
import { ApproveIcon } from '../../icons/index.ts'
import { classNames } from '../classNames.ts'
import { useFieldIds } from '../FormField/useFieldIds.ts'
import styles from './Switch.module.css'

type SwitchProps = Omit<
  ComponentProps<'input'>,
  'id' | 'type' | 'role' | 'aria-describedby' | 'aria-invalid' | 'children'
> & {
  /** What is on when the switch is on. */
  label: string
  hint?: string | undefined
}

/** A setting that is on or off and applies at once, without a button to save it. */
export function Switch({ label, hint, className, ...input }: SwitchProps) {
  const { control, hintId } = useFieldIds(hint, undefined)
  return (
    <div className={classNames(styles.field, className)}>
      <div className={styles.texts}>
        <label htmlFor={control.id} className={styles.label}>
          {label}
        </label>
        {hint && (
          <p id={hintId} className={styles.hint}>
            {hint}
          </p>
        )}
      </div>
      <span className={styles.track}>
        {/* biome-ignore lint/a11y/useAriaPropsForRole: a checkbox tells its state itself, aria-checked would repeat it */}
        <input {...input} {...control} type="checkbox" role="switch" className={styles.input} />
        <span className={styles.rail}>
          <span className={styles.knob}>
            <ApproveIcon size={12} />
          </span>
        </span>
      </span>
    </div>
  )
}
