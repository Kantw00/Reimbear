import type { ReactNode } from 'react'
import { useTranslation } from '../../i18n/index.ts'
import { ApproveIcon, InfoIcon, RefuseIcon, WarningIcon } from '../../icons/index.ts'
import { classNames } from '../classNames.ts'
import { VisuallyHidden } from '../VisuallyHidden/VisuallyHidden.tsx'
import styles from './Alert.module.css'

const ICONS = { info: InfoIcon, success: ApproveIcon, warning: WarningIcon, danger: RefuseIcon }

type AlertProps = {
  kind?: keyof typeof ICONS
  /** A few words in bold above the text. */
  title?: string
  /** What happened, then what to do. */
  children: ReactNode
  className?: string | undefined
}

/**
 * A message about what just happened or about the state of the screen. A warning or an error interrupts a screen
 * reader; information or a success waits until it has finished speaking. The kind is told by an icon and, to screen
 * readers, by a word: never by the colour alone.
 */
export function Alert({ kind = 'info', title, children, className }: AlertProps) {
  const { t } = useTranslation()
  const Icon = ICONS[kind]
  return (
    <div
      role={kind === 'danger' || kind === 'warning' ? 'alert' : 'status'}
      className={classNames(styles.alert, styles[kind], className)}
    >
      <Icon className={styles.icon} />
      <div className={styles.body}>
        <VisuallyHidden>{t(`alert.${kind}`)}</VisuallyHidden>
        {title && <strong className={styles.title}>{title}</strong>}
        <div>{children}</div>
      </div>
    </div>
  )
}
