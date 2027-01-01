import type { TaxMode as Mode } from '@reimbear/core'
import { useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { Alert, Button, Dialog, useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { focusSection, Section } from '../configure/ConfigurePage.tsx'
import { usePermission } from '../configure/usePermission.ts'

type TaxModeProps = {
  mode: Mode
  /** Reads the settings again. */
  onChanged: () => Promise<void>
}

/** How the company writes down the taxes at home, and the way to change it, which says first what follows. */
export function TaxMode({ mode, onChanged }: TaxModeProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const errorText = useErrorText()
  const isAdmin = usePermission('settings.manage')
  const isAccountant = usePermission('report.review')
  const [isAsking, setAsking] = useState(false)
  const [isSaving, setSaving] = useState(false)
  const [code, setCode] = useState<string | null>(null)

  const next: Mode = mode === 'printed' ? 'rates' : 'printed'
  const to = next === 'rates' ? 'toRates' : 'toPrinted'

  function close() {
    setAsking(false)
    setCode(null)
  }

  async function change() {
    setSaving(true)
    setCode(null)
    const { error } = await api.PATCH('/api/accounting-settings', { body: { taxMode: next } })
    setSaving(false)
    if (error) return setCode(codeOf(error))
    await onChanged()
    close()
    focusSection('taxes')
    toast.show({
      kind: 'success',
      message: t(`configure.accounting.taxes.${next === 'rates' ? 'nowRates' : 'nowPrinted'}`),
    })
  }

  return (
    <Section
      id="taxes"
      title={t('configure.accounting.taxes.title')}
      text={t(`configure.accounting.taxes.${mode}`)}
      action={
        (isAdmin || isAccountant) && (
          <Button variant="secondary" onClick={() => setAsking(true)}>
            {t(`configure.accounting.taxes.${to}`)}
          </Button>
        )
      }
    >
      {isAsking && (
        <Dialog
          open
          onClose={close}
          title={t(`configure.accounting.taxes.${to}Title`)}
          description={t(`configure.accounting.taxes.${to}Text`)}
          actions={
            <>
              <Button variant="secondary" onClick={close}>
                {t('configure.parts.cancel')}
              </Button>
              <Button loading={isSaving} onClick={() => void change()}>
                {t(`configure.accounting.taxes.${to}`)}
              </Button>
            </>
          }
        >
          {code !== null && <Alert kind="danger">{errorText(code)}</Alert>}
        </Dialog>
      )}
    </Section>
  )
}
