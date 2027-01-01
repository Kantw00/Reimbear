import { formatAmount } from '@reimbear/core'
import { useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { Alert, Button, Checkbox, Dialog, FormField, useToast } from '../../../components/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { useDates } from '../Exports/dates.ts'
import styles from './Payments.module.css'
import { type Payment, papersOf } from './paymentFiles.ts'

type CancelDialogProps = { payment: Payment; onClose: () => void; onChange: () => Promise<void> }

const NOT_SENT = { file: 'notSent', list: 'notSentList', both: 'notSentBoth' } as const

/** The bank may have the file already: the payment then ends only with the word that it was not sent, and a reason. */
export function CancelDialog({ payment, onClose, onChange }: CancelDialogProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText()
  const toast = useToast()
  const dates = useDates()
  const [notSent, setNotSent] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState<string | null>(null)
  const { id, number, firstDownloadedAt } = payment
  const isDownloaded = firstDownloadedAt !== null
  const byHand = payment.payments.filter(({ byHand, amount }) => byHand && amount > 0)
  // The payments of a list are entered by hand: that no file was sent says nothing about them.
  const notSentKey = NOT_SENT[papersOf(payment.fileKind)]

  async function cancel() {
    setBusy(true)
    const { error } = await api.POST('/api/payments/{id}/cancel', {
      params: { path: { id } },
      body: isDownloaded ? { notSent, reason: reason.trim() } : {},
    })
    if (error === undefined) {
      toast.show({ kind: 'success', message: t('accounting.payment.cancelling.done', { number }) })
      onClose()
    } else setCode(codeOf(error))
    // Someone else can have downloaded the file or closed the payment meanwhile.
    await onChange()
    setBusy(false)
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('accounting.payment.cancelling.title', { number })}
      description={
        isDownloaded
          ? t('accounting.payment.cancelling.downloaded', { date: dates.day(firstDownloadedAt) })
          : t('accounting.payment.cancelling.text')
      }
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('accounting.payment.cancelling.keep')}
          </Button>
          <Button
            variant="danger"
            loading={busy}
            disabled={isDownloaded && (!notSent || reason.trim() === '')}
            onClick={() => void cancel()}
          >
            {t('accounting.payment.prepared.cancel')}
          </Button>
        </>
      }
    >
      {byHand.length > 0 && (
        <Alert kind="warning">
          {t('accounting.payment.cancelling.byHand', {
            people: byHand
              .map(({ person, amount }) => `${person.name}, ${formatAmount(amount, payment.currency, locale)}`)
              .join('; '),
          })}
        </Alert>
      )}
      {isDownloaded && (
        <>
          <Checkbox
            label={t(`accounting.payment.cancelling.${notSentKey}`)}
            hint={t(`accounting.payment.cancelling.${notSentKey}Hint`)}
            checked={notSent}
            onChange={(event) => setNotSent(event.target.checked)}
          />
          <FormField
            label={t('accounting.payment.cancelling.reason')}
            hint={t('accounting.payment.cancelling.reasonHint')}
          >
            {(control) => (
              <textarea
                {...control}
                rows={2}
                maxLength={500}
                value={reason}
                className={styles.reason}
                onChange={(event) => setReason(event.target.value)}
              />
            )}
          </FormField>
        </>
      )}
      {code !== null && <Alert kind="danger">{errorText(code)}</Alert>}
    </Dialog>
  )
}
