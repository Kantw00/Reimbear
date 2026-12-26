import { type FormEvent, useState } from 'react'
import { useNavigate } from 'react-router'
import { useErrorText } from '../../../api/errors.ts'
import { signInAgain } from '../../../app/guards.tsx'
import { Alert, Button, Dialog, PasswordField } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './BankAccount.module.css'
import type { SendWithProof } from './useProof.ts'

type ProofDialogProps = {
  open: boolean
  /** Whether the person signs in with an identity provider, and so has no password here. */
  bySignIn: boolean
  description: string
  /** What the person came to do, on the button. */
  action: string
  onProve: SendWithProof
  onClose: () => void
  /** The page to come back to after signing in once more, and what to keep until then. */
  returnTo: string
  onLeave?: () => void
}

/** Makes sure that it is the person, and not someone at a computer that was left open. */
export function ProofDialog({ open, bySignIn, description, onClose, returnTo, onLeave, ...rest }: ProofDialogProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  return (
    <Dialog open={open} onClose={onClose} title={t('notices.bank.proof.title')} description={description}>
      {bySignIn ? (
        <div className={styles.form}>
          <p>{t('notices.bank.proof.again')}</p>
          <div className={styles.actions}>
            <Button
              onClick={() => {
                onLeave?.()
                void navigate(signInAgain(returnTo))
              }}
            >
              {t('notices.bank.proof.signIn')}
            </Button>
          </div>
        </div>
      ) : (
        <Password {...rest} />
      )}
    </Dialog>
  )
}

function Password({ action, onProve }: Pick<ProofDialogProps, 'action' | 'onProve'>) {
  const { t } = useTranslation()
  const errorText = useErrorText('proof')
  const [password, setPassword] = useState('')
  const [asked, setAsked] = useState(false)
  const [sending, setSending] = useState(false)
  const [code, setCode] = useState<string | null>(null)
  const isWrong = code === 'INVALID_CREDENTIALS'

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setAsked(true)
    if (password === '') return
    setSending(true)
    const refusal = await onProve(password)
    setSending(false)
    setCode(refusal)
  }

  function error() {
    if (asked && password === '') return t('notices.bank.proof.missing')
    return isWrong ? errorText(code) : undefined
  }

  return (
    <form className={styles.form} noValidate onSubmit={(event) => void onSubmit(event)}>
      <PasswordField
        label={t('notices.bank.proof.password')}
        value={password}
        error={error()}
        onChange={(event) => {
          setPassword(event.target.value)
          setCode(null)
        }}
      />
      {code !== null && !isWrong && <Alert kind="danger">{errorText(code)}</Alert>}
      <div className={styles.actions}>
        <Button type="submit" loading={sending}>
          {action}
        </Button>
      </div>
    </form>
  )
}
