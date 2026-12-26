import { useState } from 'react'
import { Link, useLocation } from 'react-router'
import { api } from '../../api/client.ts'
import { PATHS } from '../../app/paths.ts'
import { Alert, Button, TextField } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import { AuthScreen } from './AuthScreen.tsx'
import styles from './auth.module.css'
import { Form } from './Form.tsx'
import { type Refusal, refusalOf, useRefusalText } from './refusals.ts'

/** Asks for the email that opens the choice of a new password. */
export function ForgotPassword() {
  const { t } = useTranslation()
  const refusalText = useRefusalText()
  // What the sign-in page has to know again when the person goes back to it.
  const { search } = useLocation()
  const [email, setEmail] = useState('')
  const [view, setView] = useState<'form' | 'sent'>('form')
  const [tried, setTried] = useState(false)
  const [sending, setSending] = useState(false)
  const [refusal, setRefusal] = useState<Refusal | null>(null)

  async function send() {
    setTried(true)
    if (email === '' || sending) return
    setSending(true)
    setRefusal(null)
    const { error } = await api.POST('/api/password/forgot', { body: { email } })
    setSending(false)
    if (error) setRefusal(refusalOf(error))
    else setView('sent')
  }

  const back = (
    <Link to={{ pathname: PATHS.signIn, search }} className={styles.link}>
      {t('auth.backToSignIn')}
    </Link>
  )
  if (view === 'sent') {
    return (
      <AuthScreen view={view} title={t('auth.forgotPassword.sentTitle')}>
        <Alert kind="success">{t('auth.forgotPassword.sent')}</Alert>
        <p>{t('auth.forgotPassword.nothing', { email })}</p>
        <Button variant="secondary" fullWidth onClick={() => setView('form')}>
          {t('auth.forgotPassword.another')}
        </Button>
        {back}
      </AuthScreen>
    )
  }
  return (
    <AuthScreen view={view} title={t('auth.forgotPassword.title')} intro={t('auth.forgotPassword.intro')}>
      <Form refusal={refusal && refusalText(refusal)} onSubmit={() => void send()}>
        <TextField
          label={t('auth.email')}
          type="email"
          autoComplete="username"
          value={email}
          error={tried && email === '' ? t('auth.required') : undefined}
          onChange={(event) => setEmail(event.target.value)}
        />
        <Button type="submit" fullWidth loading={sending}>
          {t('auth.forgotPassword.action')}
        </Button>
        {back}
      </Form>
    </AuthScreen>
  )
}
