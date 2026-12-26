import { returnPath } from '@reimbear/core'
import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { api } from '../../api/client.ts'
import { codeOf, useErrorText } from '../../api/errors.ts'
import { useSession } from '../../api/session.tsx'
import { afterRecovery } from '../../app/guards.tsx'
import { PATHS } from '../../app/paths.ts'
import { Alert, Button, TextField, useToast } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import { AppCodeForm } from './AppCodeForm.tsx'
import { AuthScreen } from './AuthScreen.tsx'
import styles from './auth.module.css'
import { Form } from './Form.tsx'
import { OtherAccount } from './OtherAccount.tsx'
import { useRefusalText } from './refusals.ts'
import { type SendCode, useCodeStep } from './useCodeStep.ts'

/** The code that a session still owes after the password. */
export function SecondFactor() {
  const { t } = useTranslation()
  const { status, refresh } = useSession()
  const navigate = useNavigate()
  const query = new URLSearchParams(useLocation().search)
  const returnTo = query.get('return_to')
  const isRecovered = query.has('recovered')
  const sayEnded = useSessionEnded()
  const [view, setView] = useState<'app' | 'recovery'>('app')

  // Only once the address says it: the guard would lead someone who is signed in away from what is proposed next.
  useEffect(() => {
    if (isRecovered) void refresh()
  }, [isRecovered, refresh])

  // The guard keeps nobody here once they are signed in, except after a recovery code.
  if (status === 'signed-in') return <Recovered returnTo={returnPath(returnTo)} />
  if (view === 'recovery') {
    return (
      <AuthScreen title={t('auth.secondFactor.recoveryTitle')} intro={t('auth.secondFactor.recoveryIntro')}>
        <RecoveryForm
          onSwap={() => setView('app')}
          send={async (code) => {
            const { error } = await api.POST('/api/session/recovery-code', { body: { code } })
            if (!error) await navigate(afterRecovery(returnTo), { replace: true })
            return sayEnded(error)
          }}
        />
        <p>{t('auth.secondFactor.noCodeLeft')}</p>
        <OtherAccount />
      </AuthScreen>
    )
  }
  return (
    <AuthScreen title={t('auth.secondFactor.title')} intro={t('auth.secondFactor.intro')}>
      <AppCodeForm
        autoFocus
        hint={t('auth.secondFactor.hint')}
        wrongCode={t('auth.secondFactor.wrongCode')}
        send={async (code) => {
          const { error } = await api.POST('/api/session/second-factor', { body: { code } })
          if (!error) await refresh()
          return sayEnded(error)
        }}
      >
        <Button variant="quiet" className={styles.swap} onClick={() => setView('recovery')}>
          {t('auth.secondFactor.useRecovery')}
        </Button>
      </AppCodeForm>
      <OtherAccount />
    </AuthScreen>
  )
}

/** A session ends after a few minutes or a few wrong codes. The guard then leads to sign-in, where this says why. */
function useSessionEnded() {
  const toast = useToast()
  const errorText = useErrorText()
  return <T,>(error: T): T => {
    const code = codeOf(error)
    if (code === 'UNAUTHENTICATED') toast.show({ kind: 'warning', message: errorText(code) })
    return error
  }
}

function RecoveryForm({ send, onSwap }: { send: SendCode; onSwap: () => void }) {
  const { t } = useTranslation()
  const refusalText = useRefusalText()
  const { code, setCode, checking, refusal, submit } = useCodeStep(send)
  const [tried, setTried] = useState(false)
  const isWrong = refusal?.code === 'INVALID_CODE'

  let error: string | undefined
  if (tried && code === '') error = t('auth.required')
  else if (isWrong) error = t('auth.secondFactor.wrongRecovery')

  return (
    <Form
      refusal={refusal && !isWrong ? refusalText(refusal) : null}
      onSubmit={() => {
        setTried(true)
        if (code !== '') void submit(code)
      }}
    >
      <TextField
        autoFocus
        label={t('auth.secondFactor.recoveryCode')}
        placeholder="XXXX-XXXX-XXXX-XXXX"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        maxLength={64}
        value={code}
        error={error}
        onChange={(event) => setCode(event.target.value)}
      />
      <div className={styles.actions}>
        <Button type="submit" fullWidth loading={checking}>
          {t('auth.signIn.action')}
        </Button>
        <Button variant="quiet" className={styles.swap} onClick={onSwap}>
          {t('auth.secondFactor.useApp')}
        </Button>
      </div>
    </Form>
  )
}

/** After a sign-in with a recovery code, whose owner has probably lost their phone. */
function Recovered({ returnTo }: { returnTo: string }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const goTo = (address: string) => void navigate(address, { replace: true })
  return (
    <AuthScreen title={t('auth.secondFactor.signedIn')}>
      <Alert kind="warning" title={t('auth.secondFactor.lostTitle')}>
        {t('auth.secondFactor.lost')}
      </Alert>
      <div className={styles.actions}>
        <Button autoFocus fullWidth onClick={() => goTo(PATHS.account)}>
          {t('auth.secondFactor.setUpAgain')}
        </Button>
        <Button variant="secondary" fullWidth onClick={() => goTo(returnTo)}>
          {t('auth.secondFactor.continue')}
        </Button>
      </div>
    </AuthScreen>
  )
}
