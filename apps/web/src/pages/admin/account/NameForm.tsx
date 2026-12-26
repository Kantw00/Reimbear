import { type FormEvent, useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { useSession } from '../../../api/session.tsx'
import { Button, TextField, useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from '../admin.module.css'

/** The name of the person, as their colleagues read it. */
export function NameForm({ name: saved }: { name: string }) {
  const { t } = useTranslation()
  const toast = useToast()
  const errorText = useErrorText()
  const { refresh } = useSession()
  const [name, setName] = useState(saved)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    const typed = name.trim()
    setError(typed === '' ? t('admin.account.nameMissing') : undefined)
    if (typed === '') return
    setBusy(true)
    const answer = await api.PATCH('/api/account', { body: { name: typed } })
    // The frame shows the name too.
    if (!answer.error) await refresh()
    setBusy(false)
    if (answer.error) setError(errorText(codeOf(answer.error)))
    else toast.show({ kind: 'success', message: t('admin.account.nameSaved') })
  }

  return (
    <form noValidate className={`${styles.form} ${styles.compact}`} onSubmit={(event) => void submit(event)}>
      <TextField
        label={t('admin.account.name')}
        autoComplete="name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        error={error}
      />
      <div className={styles.buttons}>
        <Button type="submit" loading={busy}>
          {t('admin.save')}
        </Button>
      </div>
    </form>
  )
}
