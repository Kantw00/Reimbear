import { type FormEvent, useId, useState } from 'react'
import { codeOf } from '../../../api/errors.ts'
import { Button, Dialog, useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { Proof, useProof } from './Proof.tsx'
import { useDecidedFirst } from './useDecidedFirst.ts'

type ProofDialogProps = {
  title: string
  description: string
  /** What the button does. */
  action: string
  /** What is said once it is done. */
  done: string
  send: (proof: { password?: string }) => Promise<{ error?: unknown }>
  onClose: () => void
  onDecided: () => void
  /** Called before the person leaves to sign in again. */
  onLeave?: (() => void) | undefined
}

/** Asks once more before money goes to an account, and for the proof that the server wants. */
export function ProofDialog({ title, description, action, done, send, ...on }: ProofDialogProps) {
  const { onClose, onDecided, onLeave } = on
  const { t } = useTranslation()
  const toast = useToast()
  const isDecidedFirst = useDecidedFirst()
  const proof = useProof()
  const formId = useId()
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const given = proof.take()
    if (given === null || busy) return
    setBusy(true)
    const { error } = await send(given)
    setBusy(false)
    if (error === undefined) toast.show({ kind: 'success', message: done })
    else if (!isDecidedFirst(codeOf(error))) return setCode(codeOf(error))
    onClose()
    onDecided()
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      description={description}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('accounting.payment.cancel')}
          </Button>
          <Button type="submit" form={formId} loading={busy}>
            {action}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={(event) => void submit(event)}>
        <Proof proof={proof} code={code} onLeave={onLeave} />
      </form>
    </Dialog>
  )
}
