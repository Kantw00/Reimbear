import { useState } from 'react'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { Button, PasswordField } from '../../../components/index.ts'
import { saveKey } from '../../../expenses/reading/readingRoutes.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './ReceiptReading.module.css'

type KeyFormProps = {
  /** The words of the button. */
  action: string
  provider: string
  /** The server has the key. It is not tested when the provider did not answer. */
  onSaved: (isTested: boolean) => Promise<void>
}

/** Where a key is entered. It leaves the page as soon as the server has it, and never comes back. */
export function KeyForm({ action, provider, onSaved }: KeyFormProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const [key, setKey] = useState('')
  const [code, setCode] = useState<string | null>(null)
  const [isSaving, setSaving] = useState(false)

  async function save() {
    setSaving(true)
    setCode(null)
    const { error } = await saveKey(key.trim())
    const refusal = error === undefined ? null : codeOf(error)
    if (refusal === null || refusal === 'PROVIDER_DOWN') {
      setKey('')
      await onSaved(refusal === null)
    }
    setCode(refusal)
    setSaving(false)
  }

  return (
    <form
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <PasswordField
        label={t('configure.reading.key.label', { provider })}
        hint={t('configure.reading.key.hint')}
        autoComplete="new-password"
        value={key}
        onChange={({ target }) => setKey(target.value)}
        error={code === null ? undefined : errorText(code)}
      />
      {/* Read before the key is added: it stands between the field and its button. */}
      <div className={styles.leaves}>
        <h3>{t('configure.reading.key.leaves')}</h3>
        <p>{t('configure.reading.sent', { provider })}</p>
        <p>{t('configure.reading.journey.stays')}</p>
      </div>
      <div className={styles.actions}>
        <Button type="submit" loading={isSaving} disabled={key.trim() === ''}>
          {action}
        </Button>
      </div>
    </form>
  )
}
