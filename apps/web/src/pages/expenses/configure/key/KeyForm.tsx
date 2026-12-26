import { type ReactNode, useState } from 'react'
import { codeOf, useErrorText } from '../../../../api/errors.ts'
import { Button, PasswordField } from '../../../../components/index.ts'
import { useTranslation } from '../../../../i18n/index.ts'
import type { KeyArea, KeyRequests } from './area.ts'
import styles from './key.module.css'

type KeyFormProps = {
  area: KeyArea
  /** The words of the button. */
  action: string
  provider: string
  requests: KeyRequests
  /** What leaves the server once the key is there. */
  children: ReactNode
  /** The server has the key. It is not tested when the provider did not answer. */
  onSaved: (isTested: boolean) => Promise<void>
}

/** Where a key is entered. It leaves the page as soon as the server has it, and never comes back. */
export function KeyForm({ area, action, provider, requests, children, onSaved }: KeyFormProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const [key, setKey] = useState('')
  const [code, setCode] = useState<string | null>(null)
  const [isSaving, setSaving] = useState(false)

  async function save() {
    setSaving(true)
    setCode(null)
    const { error } = await requests.save(key.trim())
    const refusal = error === undefined ? null : codeOf(error)
    if (refusal === null || refusal === requests.untested) {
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
        label={t(`configure.${area}.key.label`, { provider })}
        hint={t('configure.key.hint')}
        autoComplete="new-password"
        value={key}
        onChange={({ target }) => setKey(target.value)}
        error={code === null ? undefined : errorText(code)}
      />
      {/* Read before the key is added: it stands between the field and its button. */}
      <div className={styles.leaves}>
        <h3>{t('configure.key.leaves')}</h3>
        {children}
      </div>
      <div className={styles.actions}>
        <Button type="submit" loading={isSaving} disabled={key.trim() === ''}>
          {action}
        </Button>
      </div>
    </form>
  )
}
