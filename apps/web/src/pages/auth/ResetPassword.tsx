import { useState } from 'react'
import { api } from '../../api/client.ts'
import { useSession } from '../../api/session.tsx'
import { PATHS } from '../../app/paths.ts'
import { Alert, Button, PasswordField } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import { AuthScreen } from './AuthScreen.tsx'
import { Form } from './Form.tsx'
import { LinkButton } from './LinkButton.tsx'
import { type Refusal, refusalOf, refusalOfPassword, useRefusalText } from './refusals.ts'
import { useLinkFragment } from './useLinkFragment.ts'

/** The choice of a new password, from the link of an email. */
export function ResetPassword() {
  const token = new URLSearchParams(useLinkFragment()).get('token') ?? ''
  return <Reset key={token} token={token} />
}

function Reset({ token }: { token: string }) {
  const { t } = useTranslation()
  const { status, refresh } = useSession()
  const refusalText = useRefusalText()
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [differ, setDiffer] = useState(false)
  const [sending, setSending] = useState(false)
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  const [view, setView] = useState<'form' | 'gone' | 'done'>(token === '' ? 'gone' : 'form')

  async function send() {
    if (sending) return
    const weak = refusalOfPassword(password)
    setRefusal(weak)
    setDiffer(!weak && password !== again)
    if (weak || password !== again) return
    setSending(true)
    const { error } = await api.POST('/api/password/reset', { body: { token, password } })
    setSending(false)
    if (!error) {
      setView('done')
      // The server has ended every session of the person, which can be the one of this browser.
      if (status !== 'signed-out') await refresh()
      return
    }
    const answer = refusalOf(error)
    if (answer.code === 'INVALID_TOKEN') setView('gone')
    else setRefusal(answer)
  }

  if (view === 'done') {
    return (
      <AuthScreen view={view} stamped title={t('auth.resetPassword.doneTitle')}>
        <Alert kind="success">{t('auth.resetPassword.done')}</Alert>
        <LinkButton to={PATHS.signIn}>{t('auth.goToSignIn')}</LinkButton>
      </AuthScreen>
    )
  }
  if (view === 'gone') {
    return (
      <AuthScreen view={view} title={t('auth.linkGone')}>
        <Alert kind="danger">{t('auth.resetPassword.gone')}</Alert>
        <LinkButton to={PATHS.forgotPassword}>{t('auth.resetPassword.newLink')}</LinkButton>
      </AuthScreen>
    )
  }
  const isWeak = refusal?.code === 'WEAK_PASSWORD'
  return (
    <AuthScreen view={view} title={t('auth.resetPassword.title')} intro={t('auth.resetPassword.intro')}>
      <Form refusal={refusal && !isWeak ? refusalText(refusal) : null} onSubmit={() => void send()}>
        <PasswordField
          label={t('auth.resetPassword.password')}
          hint={t('auth.passwordHint')}
          autoComplete="new-password"
          value={password}
          error={isWeak ? refusalText(refusal) : undefined}
          onChange={(event) => setPassword(event.target.value)}
        />
        <PasswordField
          label={t('auth.resetPassword.again')}
          autoComplete="new-password"
          value={again}
          error={differ ? t('auth.resetPassword.differ') : undefined}
          onChange={(event) => setAgain(event.target.value)}
        />
        <Button type="submit" fullWidth loading={sending}>
          {t('auth.resetPassword.action')}
        </Button>
      </Form>
    </AuthScreen>
  )
}
