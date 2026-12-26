import { useRef, useState } from 'react'
import { useErrorText } from '../../../api/errors.ts'
import { Alert, Button, Dialog } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import type { Decision, Waiting } from './reports.ts'
import { TextArea } from './TextArea.tsx'

type DecisionDialogProps = {
  action: Exclude<Decision, 'approve'>
  report: Pick<Waiting, 'single' | 'owner'>
  /** What was written so far. It stays when the dialog is closed. */
  reason: string
  onReason: (reason: string) => void
  isSending: boolean
  /** The code of the refusal of the last try. */
  code: string | null
  onClose: () => void
  onConfirm: (reason: string) => void
}

/** Asks why something goes back to its owner, who reads the answer. */
export function DecisionDialog({
  action,
  report,
  reason,
  onReason,
  isSending,
  code,
  onClose,
  onConfirm,
}: DecisionDialogProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const [isMissing, setMissing] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const { name } = report.owner
  const words = report.single ? 'expenseAlone' : 'report'
  const isRefusal = action === 'refuse'

  function confirm() {
    const text = reason.trim()
    setMissing(text === '')
    if (text === '') field.current?.focus()
    else onConfirm(text)
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={isRefusal ? t(`approvals.${words}.refuseTitle`) : t('approvals.decision.correctTitle')}
      description={isRefusal ? t('approvals.decision.refuseText', { name }) : t(`approvals.${words}.back`, { name })}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('approvals.decision.cancel')}
          </Button>
          <Button variant={isRefusal ? 'danger' : 'primary'} loading={isSending} onClick={confirm}>
            {isRefusal ? t(`approvals.${words}.refuse`) : t('approvals.decision.sendBack')}
          </Button>
        </>
      }
    >
      <TextArea
        ref={field}
        label={isRefusal ? t('approvals.decision.reason') : t('approvals.decision.message', { name })}
        hint={t('approvals.decision.asWritten', { name })}
        error={isMissing && reason.trim() === '' ? errorText('REASON_REQUIRED') : undefined}
        maxLength={1000}
        value={reason}
        onChange={(event) => onReason(event.target.value)}
      />
      {code !== null && <Alert kind="danger">{errorText(code)}</Alert>}
    </Dialog>
  )
}
