import { type RefObject, useState } from 'react'
import { useLocation } from 'react-router'
import { useErrorText } from '../../../api/errors.ts'
import { useSession } from '../../../api/session.tsx'
import { signInAgain } from '../../../app/guards.tsx'
import { Alert, PasswordField } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { MessageLink } from '../Exports/Parts.tsx'

/**
 * What the server asks for before money can go elsewhere: the password again, or for someone who comes from an identity
 * provider, a sign-in of a few minutes ago.
 */
export function useProof() {
  const { ssoCompanyId } = useSession()
  const [password, setPassword] = useState('')
  const [isMissing, setMissing] = useState(false)
  const needsPassword = ssoCompanyId === null

  return {
    needsPassword,
    password,
    isMissing,
    type(typed: string) {
      setPassword(typed)
      setMissing(false)
    },
    /** What to send, or null while the password is still to be typed. */
    take(): { password?: string } | null {
      if (!needsPassword) return {}
      setMissing(password === '')
      return password === '' ? null : { password }
    },
  }
}

type ProofProps = {
  proof: ReturnType<typeof useProof>
  /** The refusal of the last try. */
  code: string | null
  field?: RefObject<HTMLInputElement | null>
  /** Called before the person leaves to sign in again, for what the page needs once they are back. */
  onLeave?: (() => void) | undefined
}

/** The field for the password, and what went wrong with the request that it belongs to. */
export function Proof({ proof, code, field, onLeave }: ProofProps) {
  // It stands on the page of the payments, and on that of the teams.
  const { pathname } = useLocation()
  const { t } = useTranslation()
  const errorText = useErrorText('proof')
  const isWrong = code === 'INVALID_CREDENTIALS'
  const missing = proof.isMissing ? t('accounting.payment.proof.missing') : undefined
  return (
    <>
      {proof.needsPassword && (
        <PasswordField
          {...(field && { ref: field })}
          label={t('accounting.payment.proof.password')}
          hint={t('accounting.payment.proof.hint')}
          error={missing ?? (isWrong ? errorText(code) : undefined)}
          value={proof.password}
          onChange={(event) => proof.type(event.target.value)}
        />
      )}
      {code !== null && !isWrong && (
        <Alert kind="danger">
          <p>{errorText(code)}</p>
          {code === 'PROOF_NEEDED' && (
            <MessageLink to={signInAgain(pathname)} onClick={onLeave}>
              {t('shell.signInAgain')}
            </MessageLink>
          )}
        </Alert>
      )}
    </>
  )
}
