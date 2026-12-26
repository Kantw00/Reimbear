import { type ReactNode, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from '../../i18n/index.ts'
import { CloseIcon } from '../../icons/index.ts'
import { VisuallyHidden } from '../VisuallyHidden/VisuallyHidden.tsx'
import styles from './Dialog.module.css'
import { useModal } from './useModal.ts'

type DialogProps = {
  open: boolean
  /** Asked by Escape and by the close button. Set `open` to `false` in answer. */
  onClose: () => void
  /** What the dialog does is under way and cannot be stopped: nothing closes it until that is over. */
  busy?: boolean
  /** What the dialog asks or does, as in "Remove Luc Morel?". */
  title: string
  /** One sentence under the title. A screen reader reads it when the dialog opens. */
  description?: string
  /** A form or other content, between the description and the actions. */
  children?: ReactNode
  /** The buttons, with the one that changes nothing first: the focus goes to it when there is no field. */
  actions?: ReactNode
}

/**
 * A question or a short task that takes over the screen until it is answered. The focus stays inside, Escape closes
 * it, and the focus returns to the control that opened it. A press beside the dialog does not close it, so that
 * nothing typed is lost by accident.
 */
export function Dialog({ open, ...dialog }: DialogProps) {
  if (!open) return null
  return createPortal(<OpenDialog {...dialog} />, document.body)
}

function OpenDialog({ onClose, busy = false, title, description, children, actions }: Omit<DialogProps, 'open'>) {
  const { t } = useTranslation()
  const dialog = useRef<HTMLDivElement>(null)
  const { onKeyDown } = useModal(dialog, () => {
    if (!busy) onClose()
  })
  const titleId = useId()
  const descriptionId = useId()
  return (
    <div className={styles.backdrop}>
      {/* No `aria-modal`: `useModal` sets the rest of the page aside, and says why that attribute would be wrong. */}
      <div
        ref={dialog}
        role="dialog"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={styles.dialog}
        onKeyDown={onKeyDown}
      >
        <h2 id={titleId} className={styles.title}>
          {title}
        </h2>
        {description && (
          <p id={descriptionId} className={styles.description}>
            {description}
          </p>
        )}
        {children && <div className={styles.body}>{children}</div>}
        {actions && <div className={styles.actions}>{actions}</div>}
        {/* Last in the order of the page and first to the eye: the Tab key reaches the content before it. */}
        <button type="button" className={styles.close} disabled={busy} onClick={onClose}>
          <CloseIcon />
          <VisuallyHidden>{t('common.close')}</VisuallyHidden>
        </button>
      </div>
    </div>
  )
}
