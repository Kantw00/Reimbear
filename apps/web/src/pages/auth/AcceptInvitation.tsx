import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { api } from '../../api/client.ts'
import { useCompany } from '../../api/company.tsx'
import { codeOf } from '../../api/errors.ts'
import { useSession } from '../../api/session.tsx'
import { readTab, writeTab } from '../../api/tab-storage.ts'
import { signInAgain } from '../../app/guards.tsx'
import { PATHS } from '../../app/paths.ts'
import { Alert, Button, PasswordField, Spinner, TextField } from '../../components/index.ts'
import { type Language, useTranslation } from '../../i18n/index.ts'
import { AuthScreen } from './AuthScreen.tsx'
import { Form } from './Form.tsx'
import { LinkButton } from './LinkButton.tsx'
import { type Refusal, refusalOf, refusalOfPassword, useRefusalText } from './refusals.ts'
import { useLinkFragment } from './useLinkFragment.ts'

/** Where the invitation waits in this tab while the person signs in, which can lead through another site. */
const KEPT = 'reimbear.invitation'

type Invited = {
  companyName: string
  email: string
  accountExists: boolean
  /** The account came by the single sign-on of another company, and opens this one only with a password. */
  needsPassword?: boolean
  /** The team that the person enters and who approves for it, when the invitation says so. */
  team?: string | null
  approver?: string | null
}

/**
 * Where an invitation stands: not known to this tab, asked for, no longer good, or what it says. Only the server knows
 * that it is no longer good: without its secrets, the link of the email may still work.
 */
type State = 'unknown' | 'asking' | 'gone' | Invited

/** The answer to an invitation, from the link of an email. */
export function AcceptInvitation() {
  const fromLink = useLinkFragment()
  const [kept] = useState(() => readTab(KEPT) ?? '')
  useEffect(() => {
    if (fromLink !== '') writeTab(KEPT, fromLink)
  }, [fromLink])
  const invitation = fromLink || kept
  return <Invitation key={invitation} invitation={invitation} />
}

/** The form in which the server compares two addresses: only the capitals and the script of the domain can differ. */
function comparable(email: string): string {
  const at = email.lastIndexOf('@')
  // The browser writes the name of a host as the server does, `bücher.test` as `xn--bcher-kva.test`.
  const host = new URL(window.location.origin)
  host.hostname = email.slice(at + 1)
  return `${email.slice(0, at).toLowerCase().normalize('NFC')}@${host.hostname}`
}

function Invitation({ invitation }: { invitation: string }) {
  const { t, i18n } = useTranslation()
  const { status, user, ssoCompanyId, refresh } = useSession()
  const { choose, review } = useCompany()
  const navigate = useNavigate()
  const refusalText = useRefusalText()
  const secrets = new URLSearchParams(invitation)
  const companyId = secrets.get('company') ?? ''
  const token = secrets.get('token') ?? ''
  const [state, setState] = useState<State>(invitation === '' ? 'unknown' : 'asking')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [tried, setTried] = useState(false)
  const [sending, setSending] = useState(false)
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  const [linkSent, setLinkSent] = useState(false)

  const forget = useCallback((next: 'unknown' | 'gone') => {
    writeTab(KEPT, null)
    setState(next)
  }, [])

  const inspect = useCallback(async () => {
    setRefusal(null)
    const { data, error } = await api.POST('/api/invitations/inspect', { body: { companyId, token } })
    if (data) return setState(data)
    if (codeOf(error) === 'INVITATION_GONE') forget('gone')
    // A link that was cut short is not a well-formed one.
    else if (codeOf(error) === 'INVALID_REQUEST') forget('unknown')
    else setRefusal(refusalOf(error))
  }, [companyId, token, forget])

  useEffect(() => {
    if (invitation !== '') void inspect()
  }, [invitation, inspect])

  /** Accepts as the person who is signed in, or with a new account. */
  async function accept({ email }: Invited, account?: { name: string; password: string; locale: Language }) {
    if (sending) return
    setSending(true)
    setRefusal(null)
    const { data, error } = await api.POST('/api/invitations/accept', { body: { companyId, token, email, ...account } })
    if (data) {
      writeTab(KEPT, null)
      if (data.next === null) {
        // The tab works in the company that was just joined.
        choose(companyId)
        await review()
        await navigate(PATHS.home)
      } else {
        // The new account owes its second factor.
        await refresh()
        await navigate(PATHS.secondFactorSetup)
      }
    } else if (codeOf(error) === 'INVITATION_GONE') {
      forget('gone')
    } else if (codeOf(error) === 'SIGN_IN_REQUIRED') {
      // The address has an account by now, or the session of its owner has ended.
      setState((now) => (typeof now === 'object' ? { ...now, accountExists: true } : now))
      await refresh()
    } else {
      setRefusal(refusalOf(error))
    }
    setSending(false)
  }

  async function sendPasswordLink() {
    if (sending) return
    setSending(true)
    setRefusal(null)
    const { error } = await api.POST('/api/invitations/password-link', { body: { companyId, token } })
    if (!error) setLinkSent(true)
    else if (codeOf(error) === 'INVITATION_GONE') forget('gone')
    // The account got a password since the page was opened.
    else if (codeOf(error) === 'PASSWORD_NOT_NEEDED') await inspect()
    else setRefusal(refusalOf(error))
    setSending(false)
  }

  async function signOut() {
    setSending(true)
    setRefusal(null)
    const { error } = await api.POST('/api/session/sign-out')
    if (error) setRefusal(refusalOf(error))
    else await refresh()
    setSending(false)
  }

  if (state === 'gone' || state === 'unknown') {
    const isGone = state === 'gone'
    return (
      <AuthScreen view={state} title={t(isGone ? 'auth.invitation.goneTitle' : 'auth.invitation.unknownTitle')}>
        <Alert kind={isGone ? 'danger' : 'info'}>
          {t(isGone ? 'auth.invitation.gone' : 'auth.invitation.unknown')}
        </Alert>
        <LinkButton to={PATHS.signIn} variant="secondary">
          {t('auth.goToSignIn')}
        </LinkButton>
      </AuthScreen>
    )
  }
  if (state === 'asking') {
    return (
      <AuthScreen title={t('auth.invitation.title')}>
        {refusal ? (
          <>
            <Alert kind="danger">{refusalText(refusal)}</Alert>
            <Button fullWidth onClick={() => void inspect()}>
              {t('unreachable.action')}
            </Button>
          </>
        ) : (
          <Spinner />
        )}
      </AuthScreen>
    )
  }

  const { companyName: company, email, accountExists, team, approver } = state
  const title = t('auth.invitation.join', { company })
  const signInHere = `${PATHS.signIn}?${new URLSearchParams({ return_to: PATHS.invitation })}`
  const placement = [
    team && t('auth.invitation.team', { team }),
    approver && t('auth.invitation.approver', { approver }),
  ].filter(Boolean)
  const placed = placement.length > 0 && <p>{placement.join(' ')}</p>

  // Also someone who has typed only their password: what they still owe would lead them on in the wrong account.
  if (user && comparable(user.email) !== comparable(email)) {
    return (
      <AuthScreen view="other-address" title={title}>
        <Alert kind="danger">{t('auth.invitation.otherAddress', { invited: email, email: user.email })}</Alert>
        {refusal && <Alert kind="danger">{refusalText(refusal)}</Alert>}
        <Button fullWidth loading={sending} onClick={() => void signOut()}>
          {t('shell.signOut')}
        </Button>
      </AuthScreen>
    )
  }
  if (state.needsPassword && ssoCompanyId !== companyId) {
    return (
      <AuthScreen
        view={linkSent ? 'password-link-sent' : 'needs-password'}
        title={title}
        intro={t('auth.invitation.needsPassword', { email, company })}
      >
        {placed}
        {linkSent && <Alert kind="success">{t('auth.invitation.passwordLinkSent', { email })}</Alert>}
        {refusal && <Alert kind="danger">{refusalText(refusal)}</Alert>}
        {linkSent ? (
          <LinkButton to={signInHere}>{t('auth.invitation.signIn', { company })}</LinkButton>
        ) : (
          <Button fullWidth loading={sending} onClick={() => void sendPasswordLink()}>
            {t('auth.invitation.sendPasswordLink')}
          </Button>
        )}
      </AuthScreen>
    )
  }
  if (status === 'signed-in' && user) {
    return (
      <AuthScreen
        view="signed-in"
        title={title}
        intro={t('auth.invitation.signedIn', { name: user.name, email: user.email, company })}
      >
        {placed}
        {refusal && (
          <Alert kind="danger">
            <p>{refusalText(refusal)}</p>
            {refusal.code === 'SSO_SESSION_OTHER_COMPANY' && (
              <Link to={signInAgain(PATHS.invitation)}>{t('shell.signInAgain')}</Link>
            )}
          </Alert>
        )}
        <Button fullWidth loading={sending} onClick={() => void accept(state)}>
          {title}
        </Button>
      </AuthScreen>
    )
  }

  if (accountExists) {
    return (
      <AuthScreen view="has-account" title={title} intro={t('auth.invitation.hasAccount', { email })}>
        {placed}
        <LinkButton to={signInHere}>{t('auth.invitation.signIn', { company })}</LinkButton>
      </AuthScreen>
    )
  }

  function join(invited: Invited) {
    setTried(true)
    const weak = refusalOfPassword(password)
    setRefusal(weak)
    if (!weak && name !== '') void accept(invited, { name, password, locale: i18n.language as Language })
  }

  const isWeak = refusal?.code === 'WEAK_PASSWORD'
  const required = t('auth.required')
  return (
    <AuthScreen view="new" title={title} intro={t('auth.invitation.new', { company, email })}>
      {placed}
      <Form refusal={refusal && !isWeak ? refusalText(refusal) : null} onSubmit={() => join(state)}>
        <TextField
          label={t('auth.yourName')}
          autoComplete="name"
          value={name}
          error={tried && name === '' ? required : undefined}
          onChange={(event) => setName(event.target.value)}
        />
        <PasswordField
          label={t('auth.password')}
          hint={t('auth.passwordHint')}
          autoComplete="new-password"
          value={password}
          error={isWeak ? refusalText(refusal) : undefined}
          onChange={(event) => setPassword(event.target.value)}
        />
        <Button type="submit" fullWidth loading={sending}>
          {title}
        </Button>
      </Form>
    </AuthScreen>
  )
}
