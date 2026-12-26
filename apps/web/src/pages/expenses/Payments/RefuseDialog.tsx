import type { paths } from '@reimbear/api-types'
import { useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { Alert, Button, Dialog, useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { useDecidedFirst } from './useDecidedFirst.ts'

type Account =
  paths['/api/bank-accounts/pending']['get']['responses'][200]['content']['application/json']['accounts'][number]

type RefuseDialogProps = {
  account: Pick<Account, 'id' | 'paidEnd'>
  onClose: () => void
  onDecided: () => void
}

/** Asks before an account is refused, and says what that stops: the account before it can go on hold too. */
export function RefuseDialog({ account, onClose, onDecided }: RefuseDialogProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const toast = useToast()
  const isDecidedFirst = useDecidedFirst()
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState<string | null>(null)
  // The account before can have been refused too: only a confirmed one is on hold.
  const { paidEnd: end } = account

  async function refuse() {
    setBusy(true)
    const { error } = await api.POST('/api/bank-accounts/{id}/refuse', { params: { path: { id: account.id } } })
    setBusy(false)
    if (error === undefined) {
      toast.show(
        end === null
          ? { kind: 'success', message: t('accounting.payment.confirm.refused') }
          : { kind: 'warning', message: t('accounting.payment.confirm.refusedChange', { end }) },
      )
    } else if (!isDecidedFirst(codeOf(error))) return setCode(codeOf(error))
    onClose()
    onDecided()
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('accounting.payment.confirm.noTitle')}
      description={
        end === null ? t('accounting.payment.confirm.noText') : t('accounting.payment.confirm.noTextChange', { end })
      }
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('accounting.payment.cancel')}
          </Button>
          <Button variant="danger" loading={busy} onClick={() => void refuse()}>
            {t('accounting.payment.confirm.refuse')}
          </Button>
        </>
      }
    >
      {code !== null && <Alert kind="danger">{errorText(code)}</Alert>}
    </Dialog>
  )
}
