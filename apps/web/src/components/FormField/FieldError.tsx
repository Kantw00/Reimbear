import { WarningIcon } from '../../icons/index.ts'
import styles from './FormField.module.css'

/**
 * The place where the error of a control shows. It is on the page from the start, empty, because a screen reader
 * announces what appears inside an alert, and not always an alert that appears with its text.
 */
export function FieldError({ id, children }: { id: string; children: string | undefined }) {
  return (
    <div id={id} role="alert">
      {children && (
        <span className={styles.message}>
          <WarningIcon size={18} />
          {children}
        </span>
      )}
    </div>
  )
}
