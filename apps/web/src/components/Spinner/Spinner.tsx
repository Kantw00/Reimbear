import { useTranslation } from '../../i18n/index.ts'
import { classNames } from '../classNames.ts'
import { VisuallyHidden } from '../VisuallyHidden/VisuallyHidden.tsx'
import styles from './Spinner.module.css'

type SpinnerProps = {
  /** What is loading, for screen readers. Without it, the spinner says "Loading". */
  label?: string
  /** For a spinner beside a text that already says what is happening: it is then only a picture. */
  decorative?: boolean
  /** Width and height, in pixels. */
  size?: number
  className?: string | undefined
}

/** A turning ring for a wait of unknown length. It takes the colour of the text around it. */
export function Spinner({ label, decorative = false, size = 24, className }: SpinnerProps) {
  const { t } = useTranslation()
  const ring = (
    <svg
      className={styles.ring}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
    >
      <circle className={styles.track} cx="12" cy="12" r="9" />
      <path d="M21 12a9 9 0 0 0-9-9" />
    </svg>
  )
  if (decorative) return <span className={classNames(styles.spinner, className)}>{ring}</span>
  return (
    <span role="status" className={classNames(styles.spinner, className)}>
      {ring}
      <VisuallyHidden>{label ?? t('common.loading')}</VisuallyHidden>
    </span>
  )
}
