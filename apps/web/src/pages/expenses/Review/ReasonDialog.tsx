import type { ReactNode } from 'react'
import { Alert, Button, Dialog } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { TextArea } from './TextArea.tsx'

type ReasonDialogProps = {
  title: string
  /** What happens then. */
  description: string
  /** The button that does it. */
  action: string
  /** Who reads the reason. */
  hint: string
  reason: string
  onReason: (reason: string) => void
  busy: boolean
  /** Why it did not work, in words. */
  error?: string | null
  onConfirm: () => void
  onClose: () => void
  children?: ReactNode
}

/** A question that needs a reason. It stays open until the server has answered. */
export function ReasonDialog(props: ReasonDialogProps) {
  const { title, description, action, hint, reason, onReason, busy, error = null, onConfirm, onClose, children } = props
  const { t } = useTranslation()
  return (
    <Dialog
      open
      onClose={() => !busy && onClose()}
      title={title}
      description={description}
      actions={
        <>
          <Button variant="secondary" onClick={() => !busy && onClose()}>
            {t('accounting.review.cancel')}
          </Button>
          <Button disabled={reason.trim() === ''} loading={busy} onClick={onConfirm}>
            {action}
          </Button>
        </>
      }
    >
      {children}
      {error !== null && <Alert kind="danger">{error}</Alert>}
      <TextArea
        label={t('accounting.review.reason')}
        hint={hint}
        maxLength={1000}
        value={reason}
        onChange={(event) => onReason(event.target.value)}
      />
    </Dialog>
  )
}
