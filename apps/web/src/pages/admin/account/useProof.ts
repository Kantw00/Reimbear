import { useState } from 'react'
import { useSession } from '../../../api/session.tsx'

/** Sends the change, with the password when there is one. Gives the code of a refusal, or null once it is made. */
export type SendWithProof = (password?: string) => Promise<string | null>

/**
 * Leads to a change that asks again who the person is. With a password, the question comes before the change. With
 * single sign-on only the server knows how long ago the person signed in, so the question comes when it says so.
 */
export function useProof(send: SendWithProof) {
  const { ssoCompanyId } = useSession()
  const [isAsking, setAsking] = useState(false)
  const [sending, setSending] = useState(false)
  const [code, setCode] = useState<string | null>(null)

  async function start() {
    setCode(null)
    if (ssoCompanyId === null) return setAsking(true)
    setSending(true)
    const refusal = await send()
    setSending(false)
    if (refusal === 'PROOF_NEEDED') setAsking(true)
    else setCode(refusal)
  }

  return {
    sending,
    /** Why the change was refused, when that has nothing to do with who the person is. */
    code,
    start,
    dialog: { open: isAsking, bySignIn: ssoCompanyId !== null, onProve: send, onClose: () => setAsking(false) },
  }
}
