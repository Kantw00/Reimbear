import type { ComponentProps, ReactNode } from 'react'
import { useTranslation } from '../../i18n/index.ts'
import { classNames } from '../classNames.ts'
import { Spinner } from '../Spinner/Spinner.tsx'
import { VisuallyHidden } from '../VisuallyHidden/VisuallyHidden.tsx'
import styles from './Button.module.css'

type ButtonProps = Omit<ComponentProps<'button'>, 'aria-busy' | 'aria-disabled'> & {
  /** `primary` for the one main action of a screen, `danger` for an action that removes something. */
  variant?: 'primary' | 'secondary' | 'quiet' | 'danger'
  /**
   * The action is under way. The button keeps its place, its width and the focus, says "Loading" to screen readers
   * and ignores presses.
   */
  loading?: boolean
  /** An icon shown before the label. */
  icon?: ReactNode
  /** Takes the whole width of its container, as the main action of a form does on a phone. */
  fullWidth?: boolean
}

/** A button. Its label names the action, as in "Submit report". It does not submit a form unless `type="submit"`. */
export function Button({
  variant = 'primary',
  loading = false,
  icon,
  fullWidth = false,
  type = 'button',
  className,
  onClick,
  children,
  ...rest
}: ButtonProps) {
  const { t } = useTranslation()
  return (
    <button
      {...rest}
      type={type}
      className={classNames(styles.button, styles[variant], fullWidth && styles.fullWidth, className)}
      aria-busy={loading || undefined}
      aria-disabled={loading || undefined}
      onClick={(event) => {
        // Stopping the press here also stops a form from being sent a second time.
        if (loading) event.preventDefault()
        else onClick?.(event)
      }}
    >
      <span className={styles.content}>
        {icon}
        {children}
      </span>
      {loading && (
        <>
          {' '}
          <span className={styles.loading}>
            <Spinner decorative />
            <VisuallyHidden>{t('common.loading')}</VisuallyHidden>
          </span>
        </>
      )}
    </button>
  )
}
