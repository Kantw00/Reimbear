import { formatAmount } from '@reimbear/core'
import { useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { useSession } from '../../../api/session.tsx'
import { Button, Checkbox, Dialog, useToast } from '../../../components/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { type Payment, toldBy } from './paymentFiles.ts'

type ReimburseDialogProps = {
  payment: Payment
  onClose: () => void
  onChange: () => Promise<void>
  onReimbursed: (payment: Payment) => void
}

/** Nothing takes this back and people are told that they were paid, so it needs the word that they were. */
export function ReimburseDialog({ payment, onClose, onChange, onReimbursed }: ReimburseDialogProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText()
  const toast = useToast()
  const { user } = useSession()
  const [isPaid, setPaid] = useState(false)
  const [busy, setBusy] = useState(false)
  const { id, number, total, currency, payments, hasFile } = payment
  const isAlsoByHand = payments.some(({ byHand, amount }) => byHand && amount > 0)

  async function reimburse() {
    setBusy(true)
    const { data, error } = await api.POST('/api/payments/{id}/reimbursed', { params: { path: { id } } })
    if (data) {
      onClose()
      onReimbursed(data)
    } else {
      // Someone else can have closed the payment meanwhile, and this dialog then goes with it.
      toast.show({ kind: 'danger', message: errorText(codeOf(error)) })
    }
    await onChange()
    setBusy(false)
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('accounting.payment.reimbursing.title', { number })}
      description={t('accounting.payment.reimbursing.text', {
        amount: formatAmount(total, currency, locale),
        count: toldBy(payment, user?.id).length,
      })}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('accounting.payment.reimbursing.notYet')}
          </Button>
          <Button loading={busy} disabled={!isPaid} onClick={() => void reimburse()}>
            {t('accounting.payment.prepared.reimburse')}
          </Button>
        </>
      }
    >
      <Checkbox
        label={t(`accounting.payment.reimbursing.${hasFile ? (isAlsoByHand ? 'paidBoth' : 'paid') : 'paidByHand'}`)}
        checked={isPaid}
        onChange={(event) => setPaid(event.target.checked)}
      />
    </Dialog>
  )
}
