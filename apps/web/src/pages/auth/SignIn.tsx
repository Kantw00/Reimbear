import { returnPath } from '@reimbear/core'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { api } from '../../api/client.ts'
import { useSession } from '../../api/session.tsx'
import { readTab, writeTab } from '../../api/tab-storage.ts'
import { PATHS } from '../../app/paths.ts'
import { Alert, Button, PasswordField, TextField } from '../../components/index.ts'
import { type Language, useTranslation } from '../../i18n/index.ts'
import { SecurityIcon } from '../../icons/index.ts'
import { AboutLink } from '../about/AboutLink.tsx'
import { AuthScreen } from './AuthScreen.tsx'
import styles from './auth.module.css'
import { Form } from './Form.tsx'
import { leaveFor } from './leave.ts'
import { type Refusal, refusalOf, useRefusalText } from './refusals.ts'

type Provider = { companyId: string; companyName: string; providerId: string; name: string }

/** The button that looks for the identity providers of the address. The other one signs in with the password. */
const SSO = 'sso'

/**
 * Where the page that was wanted waits in this tab. An identity provider that refuses sends the browser back without
 * it.
 */
const RETURN_TO = 'reimbear.sso-return'

/** Sign-in with a password, or with the identity provider of a company. */
export function SignIn() {
  const { t, i18n } = useTranslation()
  const { refresh } = useSession()
  const refusalText = useRefusalText()
  const { search } = useLocation()
  const navigate = useNavigate()
  const query = new URLSearchParams(search)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  /** The button that was pressed last, which decides the fields that must be filled in. */
  const [pressed, setPressed] = useState<string | null>(null)
  /** What is on its way: `password`, `sso` or the id of a provider. */
  const [busy, setBusy] = useState<string | null>(null)
  /** Those of the address, once they were asked for. */
  const [providers, setProviders] = useState<Provider[] | null>(null)
  const [refusal, setRefusal] = useState<Refusal | null>(() => {
    // An identity provider sends the browser back with a new page, so the refusal comes in the address.
    const code = query.get('sso_error')
    if (code === null) return null
    const wait = Number(query.get('retry_after'))
    return code === 'RATE_LIMITED' && Number.isInteger(wait) && wait > 0 ? { code, retryAfter: wait } : { code }
  })
  const emailField = useRef<HTMLInputElement>(null)

  // Back in the address, it is where every way to sign in leads.
  useEffect(() => {
    const now = new URLSearchParams(search)
    const wanted = readTab(RETURN_TO)
    if (!now.has('sso_error') || wanted === null) return
    writeTab(RETURN_TO, null)
    if (now.has('return_to')) return
    now.set('return_to', wanted)
    void navigate({ search: `?${now}` }, { replace: true })
  }, [search, navigate])

  /** Sends one request at a time. The one that changes the page is the last. */
  async function during(what: string, send: () => Promise<Refusal | null>) {
    if (busy !== null) return
    setBusy(what)
    setRefusal(null)
    setRefusal(await send())
    setBusy(null)
  }

  const signIn = () =>
    during('password', async () => {
      const { error } = await api.POST('/api/session/password', { body: { email, password } })
      if (error) return refusalOf(error)
      // The session now owes its second factor, and the guard leads to that page.
      await refresh()
      return null
    })

  const discover = () =>
    during(SSO, async () => {
      const { data, error } = await api.POST('/api/sso/discover', { body: { email } })
      if (error) return refusalOf(error)
      setProviders(data.providers)
      if (data.providers.length === 0) emailField.current?.focus()
      return null
    })

  const start = ({ companyId, providerId }: Provider) =>
    during(providerId, async () => {
      const returnTo = returnPath(query.get('return_to'))
      const { data, error } = await api.POST('/api/sso/{companyId}/{providerId}/start', {
        params: { path: { companyId, providerId } },
        body: { returnTo, locale: i18n.language as Language },
      })
      if (error) return refusalOf(error)
      writeTab(RETURN_TO, returnTo === PATHS.home ? null : returnTo)
      leaveFor(data.url)
      return null
    })

  function send(button: string) {
    setPressed(button)
    if (email === '' || (button !== SSO && password === '')) return
    void (button === SSO ? discover() : signIn())
  }

  function nameOf({ name, companyName }: Provider): string {
    const isAlone = providers?.filter((other) => other.name === name).length === 1
    return isAlone ? t('auth.signIn.provider', { name }) : t('auth.signIn.providerOf', { name, company: companyName })
  }

  let problem = refusal && refusalText(refusal)
  if (refusal?.code === 'INVALID_CREDENTIALS') problem = t('auth.signIn.wrong')
  if (refusal?.code === 'MEMBERSHIP_REMOVED') problem = t('auth.signIn.removed')

  const required = t('auth.required')
  return (
    <AuthScreen title={t('auth.signIn.title')} foot={<AboutLink />}>
      <Form compact onSubmit={send} refusal={problem}>
        <TextField
          ref={emailField}
          label={t('auth.email')}
          type="email"
          autoComplete="username"
          value={email}
          error={pressed !== null && email === '' ? required : undefined}
          onChange={(event) => {
            setEmail(event.target.value)
            setProviders(null)
          }}
        />
        <PasswordField
          label={t('auth.password')}
          value={password}
          error={pressed !== null && pressed !== SSO && password === '' ? required : undefined}
          onChange={(event) => setPassword(event.target.value)}
        />
        <Button type="submit" fullWidth loading={busy === 'password'}>
          {t('auth.signIn.action')}
        </Button>
        <Link to={{ pathname: PATHS.forgotPassword, search }} className={styles.link}>
          {t('auth.signIn.forgot')}
        </Link>
        <div className={styles.other}>
          {providers === null && (
            <Button type="submit" name={SSO} variant="secondary" fullWidth loading={busy === SSO}>
              {t('auth.signIn.sso')}
            </Button>
          )}
          {providers?.length === 0 && <Alert>{t('auth.signIn.noSso', { email })}</Alert>}
          {providers?.map((provider, index) => (
            <Button
              key={provider.providerId}
              variant="secondary"
              fullWidth
              icon={<SecurityIcon />}
              // It takes the place of the button that was pressed.
              autoFocus={index === 0}
              loading={busy === provider.providerId}
              onClick={() => void start(provider)}
            >
              {nameOf(provider)}
            </Button>
          ))}
        </div>
      </Form>
    </AuthScreen>
  )
}
