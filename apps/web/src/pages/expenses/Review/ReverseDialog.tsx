import { useRef, useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { ReasonDialog } from './ReasonDialog.tsx'
import type { Group } from './reviewData.ts'

type ReverseDialogProps = {
  group: Group
  /** What the whole report is worth, in words. */
  amount: string
  onClose: () => void
  /** Loads what is there now. The dialog waits for it. */
  onDone: () => Promise<void>
}

/** Takes back a report that was reviewed. Nothing is deleted: the server adds the negative of it. */
export function ReverseDialog({ group: { report, owner }, amount, onClose, onDone }: ReverseDialogProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const toast = useToast()
  const [reason, setReason] = useState('')
  const [isBusy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** What was sent last. An answer can be lost on its way: the same request then finds what the first one made. */
  const attempt = useRef<{ id: string; reason: string } | null>(null)

  async function reverse() {
    const text = reason.trim()
    if (attempt.current?.reason !== text) attempt.current = { id: crypto.randomUUID(), reason: text }
    setBusy(true)
    const { error } = await api.POST('/api/review/{id}/reverse', {
      params: { path: { id: report.id } },
      body: attempt.current,
    })
    if (error) {
      setBusy(false)
      return setError(errorText(codeOf(error)))
    }
    toast.show({
      kind: 'success',
      title: t('accounting.review.reversal.done'),
      message: t('accounting.review.reversal.doneText', { name: owner }),
    })
    await onDone()
  }

  return (
    <ReasonDialog
      title={t(report.single ? 'accounting.review.reversal.titleAlone' : 'accounting.review.reversal.title')}
      description={t('accounting.review.reversal.text', { amount })}
      action={t('accounting.review.reverse')}
      hint={t('accounting.review.reversal.hint', { name: owner })}
      reason={reason}
      onReason={setReason}
      busy={isBusy}
      error={error}
      onConfirm={() => void reverse()}
      onClose={onClose}
    >
      <p>{t('accounting.review.reversal.more', { name: owner })}</p>
    </ReasonDialog>
  )
}
