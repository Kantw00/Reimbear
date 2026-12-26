import { useState } from 'react'
import { Link } from 'react-router'
import { api } from '../../api/client.ts'
import { PATHS } from '../../app/paths.ts'
import { Alert, Button, PasswordField } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import { AuthScreen } from './AuthScreen.tsx'
import styles from './auth.module.css'
import { Form } from './Form.tsx'
import { LinkButton } from './LinkButton.tsx'
import { type Refusal, refusalOf, useRefusalText } from './refusals.ts'
import { useLinkFragment } from './useLinkFragment.ts'

/** The confirmation of an address, from the link of an email. */
export function VerifyEmail() {
  const token = new URLSearchParams(useLinkFragment()).get('token') ?? ''
  return <Verify key={token} token={token} />
}

function Verify({ token }: { token: string }) {
  const { t } = useTranslation()
  const refusalText = useRefusalText()
  const [password, setPassword] = useState('')
  const [tried, setTried] = useState(false)
  const [sending, setSending] = useState(false)
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  const [view, setView] = useState<'form' | 'gone' | 'done'>(token === '' ? 'gone' : 'form')

  async function send() {
    setTried(true)
    if (password === '' || sending) return
    setSending(true)
    setRefusal(null)
    const { error } = await api.POST('/api/email/verify', { body: { token, password } })
    setSending(false)
    if (!error) return setView('done')
    const answer = refusalOf(error)
    // An installation where nobody can sign up has no address to confirm, and does not know the question.
    if (['INVALID_TOKEN', 'NOT_FOUND'].includes(answer.code)) setView('gone')
    else setRefusal(answer)
  }

  if (view === 'done') {
    return (
      <AuthScreen view={view} stamped title={t('auth.verifyEmail.doneTitle')}>
        <Alert kind="success">{t('auth.verifyEmail.done')}</Alert>
        <LinkButton to={PATHS.signIn}>{t('auth.goToSignIn')}</LinkButton>
      </AuthScreen>
    )
  }
  if (view === 'gone') {
    return (
      <AuthScreen view={view} title={t('auth.linkGone')}>
        <Alert kind="danger">{t('auth.verifyEmail.gone')}</Alert>
        <div className={styles.actions}>
          <LinkButton to={PATHS.signIn}>{t('auth.goToSignIn')}</LinkButton>
          <LinkButton to={PATHS.forgotPassword} variant="secondary">
            {t('auth.verifyEmail.reset')}
          </LinkButton>
        </div>
      </AuthScreen>
    )
  }
  const isWrong = refusal?.code === 'INVALID_CREDENTIALS'
  return (
    <AuthScreen view={view} title={t('auth.verifyEmail.title')} intro={t('auth.verifyEmail.intro')}>
      <Form
        refusal={refusal && (isWrong ? t('auth.verifyEmail.wrongPassword') : refusalText(refusal))}
        onSubmit={() => void send()}
      >
        <PasswordField
          label={t('auth.password')}
          value={password}
          error={tried && password === '' ? t('auth.required') : undefined}
          onChange={(event) => setPassword(event.target.value)}
        />
        <Button type="submit" fullWidth loading={sending}>
          {t('auth.verifyEmail.action')}
        </Button>
        {isWrong && (
          <Link to={PATHS.forgotPassword} className={styles.link}>
            {t('auth.verifyEmail.notMine')}
          </Link>
        )}
      </Form>
    </AuthScreen>
  )
}
