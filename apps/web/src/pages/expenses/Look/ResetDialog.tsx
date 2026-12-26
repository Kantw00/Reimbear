import { useState } from 'react'
import { api, inCompany } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { Alert, Button, Dialog } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'

type ResetDialogProps = {
  /** The id of the company whose look goes away. */
  company: string
  /** The name that goes away, or that of the company. */
  name: string
  onClose: () => void
  /** Called once the server has taken the look away. */
  onReset: () => void
}

/** Asks before the look of the company is taken away, since it goes from every screen at once. */
export function ResetDialog({ company, name, onClose, onReset }: ResetDialogProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const [asking, setAsking] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)

  async function reset() {
    setAsking(true)
    setRefusal(null)
    const { error } = await api.POST('/api/look/reset', { headers: inCompany(company) })
    setAsking(false)
    if (error) setRefusal(codeOf(error))
    else onReset()
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('configure.look.resetTitle')}
      description={t('configure.look.resetText', { name })}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('configure.look.resetKeep', { name })}
          </Button>
          <Button loading={asking} onClick={() => void reset()}>
            {t('configure.look.resetConfirm')}
          </Button>
        </>
      }
    >
      {refusal !== null && <Alert kind="danger">{errorText(refusal)}</Alert>}
    </Dialog>
  )
}
