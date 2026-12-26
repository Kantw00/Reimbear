import { useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { PasswordField } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { ActionDialog } from '../actions.tsx'

const isWrong = (error: unknown) => codeOf(error) === 'INVALID_CREDENTIALS'

/** What is wrong with a password that the server finds too weak, as the code of a text. */
function weaknessOf(error: unknown): string | null {
  if (codeOf(error) !== 'WEAK_PASSWORD') return null
  const { reason } = error as { reason?: unknown }
  return typeof reason === 'string' ? reason : 'WEAK_PASSWORD'
}

/** Changes the password, once the present one is given. */
export function PasswordDialog({ onDone, onClose }: { onDone: () => unknown; onClose: () => void }) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [refusal, setRefusal] = useState<{ current?: string; next?: string }>({})

  function send() {
    setRefusal({
      ...(currentPassword === '' && { current: t('admin.fillIn') }),
      ...(newPassword === '' && { next: t('admin.fillIn') }),
    })
    if (currentPassword === '' || newPassword === '') return null
    return api.POST('/api/account/password', { body: { currentPassword, newPassword } })
  }

  function onRefused(error: unknown): boolean {
    const weakness = weaknessOf(error)
    if (isWrong(error)) setRefusal({ current: t('admin.account.wrongPassword') })
    else if (weakness !== null) setRefusal({ next: errorText(weakness) })
    else return false
    return true
  }

  return (
    <ActionDialog
      title={t('admin.account.passwordDialog.title')}
      description={t('admin.account.passwordDialog.text')}
      action={t('admin.account.passwordDialog.action')}
      send={send}
      onRefused={onRefused}
      onDone={onDone}
      onClose={onClose}
    >
      <PasswordField
        label={t('admin.account.passwordDialog.current')}
        value={currentPassword}
        onChange={(event) => setCurrentPassword(event.target.value)}
        error={refusal.current}
      />
      <PasswordField
        label={t('admin.account.passwordDialog.new')}
        hint={t('admin.account.passwordDialog.newHint')}
        autoComplete="new-password"
        value={newPassword}
        onChange={(event) => setNewPassword(event.target.value)}
        error={refusal.next}
      />
    </ActionDialog>
  )
}

type ConfirmedDialogProps<T> = {
  title: string
  description: string
  action: string
  send: (password: string) => ReturnType<Parameters<typeof ActionDialog<T>>[0]['send']>
  onDone: (data: T | undefined) => unknown
  onClose: () => void
}

/** A change of the second factor, which the password confirms. */
export function ConfirmedDialog<T>({ send, ...dialog }: ConfirmedDialogProps<T>) {
  const { t } = useTranslation()
  const [password, setPassword] = useState('')
  const [refusal, setRefusal] = useState<string>()
  return (
    <ActionDialog
      {...dialog}
      send={() => {
        setRefusal(password === '' ? t('admin.fillIn') : undefined)
        return password === '' ? null : send(password)
      }}
      onRefused={(error) => {
        if (isWrong(error)) setRefusal(t('admin.account.wrongPassword'))
        return isWrong(error)
      }}
    >
      <PasswordField
        label={t('admin.account.password')}
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        error={refusal}
      />
    </ActionDialog>
  )
}
