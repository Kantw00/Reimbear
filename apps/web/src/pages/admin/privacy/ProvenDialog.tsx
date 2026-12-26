import { type ComponentProps, useState } from 'react'
import { useNavigate } from 'react-router'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { useSession } from '../../../api/session.tsx'
import { signInAgain } from '../../../app/guards.tsx'
import { Alert, Button, PasswordField } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { ActionDialog } from '../actions.tsx'
import type { Reply } from '../useAnswer.ts'

/** What shows the server that it is the person: nothing with single sign-on, where it knows when they signed in. */
export type Proof = { password?: string }

type ProvenDialogProps<T> = Omit<ComponentProps<typeof ActionDialog<T>>, 'send'> & {
  send: (proof: Proof) => Promise<Reply<T>> | null
  /** The page to come back to after signing in once more. */
  returnTo: string
}

/**
 * A dialog for what the server only does once it is sure who asks. It says first what is done, then asks for the proof.
 */
export function ProvenDialog<T>({ send, returnTo, onRefused, children, ...dialog }: ProvenDialogProps<T>) {
  const { t } = useTranslation()
  const errorText = useErrorText('proof')
  const navigate = useNavigate()
  const bySignIn = useSession().ssoCompanyId !== null
  const [password, setPassword] = useState('')
  const [wrong, setWrong] = useState<string>()
  const [isTooOld, setTooOld] = useState(false)

  function prove() {
    if (bySignIn) return send({})
    setWrong(password === '' ? t('notices.bank.proof.missing') : undefined)
    return password === '' ? null : send({ password })
  }

  function refused(error: unknown): boolean {
    const code = codeOf(error)
    if (code === 'INVALID_CREDENTIALS') setWrong(errorText(code))
    else if (code === 'PROOF_NEEDED' && bySignIn) setTooOld(true)
    else return onRefused?.(error) ?? false
    return true
  }

  return (
    <ActionDialog {...dialog} send={prove} onRefused={refused}>
      {children}
      {!bySignIn && (
        <PasswordField
          label={t('notices.bank.proof.password')}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          error={wrong}
        />
      )}
      {isTooOld && (
        <Alert kind="warning">
          <p>{t('notices.bank.proof.again')}</p>
          <Button variant="secondary" onClick={() => void navigate(signInAgain(returnTo))}>
            {t('notices.bank.proof.signIn')}
          </Button>
        </Alert>
      )}
    </ActionDialog>
  )
}
