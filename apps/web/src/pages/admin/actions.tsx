import { type ComponentProps, type FormEvent, type ReactNode, useId, useState } from 'react'
import { codeOf, useErrorText } from '../../api/errors.ts'
import { Alert, Button, Dialog, useToast } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import { type Refusal, refusalOf, useRefusalText } from '../auth/refusals.ts'
import styles from './admin.module.css'
import type { Reply } from './useAnswer.ts'

type ActionButtonProps<T> = Omit<ComponentProps<typeof Button>, 'onClick' | 'loading' | 'type'> & {
  send: () => Promise<Reply<T>>
  /** Called with what the server gave, once the change is made. */
  onDone: (data: T | undefined) => unknown
  /** Shows a refusal in the page. Without it, a message at the edge of the screen says why. */
  onRefused?: (code: string) => void
}

/** A button that asks the server for something at once. It ignores presses until it has an answer. */
export function ActionButton<T>({ send, onDone, onRefused, ...button }: ActionButtonProps<T>) {
  const toast = useToast()
  const errorText = useErrorText()
  const [busy, setBusy] = useState(false)

  async function run() {
    setBusy(true)
    const { data, error } = await send()
    setBusy(false)
    if (error === undefined) return void onDone(data)
    const code = codeOf(error)
    if (onRefused) onRefused(code)
    else toast.show({ kind: 'danger', message: errorText(code) })
  }

  return <Button {...button} loading={busy} onClick={() => void run()} />
}

/** A button of a row: words without a frame. */
export function RowAction({ children, ...button }: Omit<ComponentProps<typeof Button>, 'variant' | 'className'>) {
  return (
    <Button {...button} variant="quiet" className={styles.rowAction}>
      {children}
    </Button>
  )
}

type ActionDialogProps<T> = {
  title: string
  /** What the action does, and what stops working. */
  description?: string
  /** The label of the button that does it. */
  action: string
  danger?: boolean
  /** There is nothing to do any more: only closing is left. */
  disabled?: boolean
  /** Sends the request, or gives null to stay in the dialog, where a field then says what is missing. */
  send: () => Promise<Reply<T>> | null
  /** Tells whether a field of the dialog shows the refusal. Any other is shown under the fields. */
  onRefused?: (error: unknown) => boolean
  /** Called with what the server gave, once the change is made. It closes the dialog. */
  onDone: (data: T | undefined) => unknown
  onClose: () => void
  /** The fields. */
  children?: ReactNode
}

/** A dialog that asks the server for one change. A refusal is explained in the dialog, which stays open. */
export function ActionDialog<T>({
  title,
  description,
  action,
  danger = false,
  disabled = false,
  send,
  onRefused,
  onDone,
  onClose,
  children,
}: ActionDialogProps<T>) {
  const { t } = useTranslation()
  const refusalText = useRefusalText()
  const form = useId()
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<Refusal | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    // A dialog can stand in a form of the page, which React would tell of this one too.
    event.stopPropagation()
    if (busy || disabled) return
    setRefusal(null)
    const request = send()
    if (request === null) return
    setBusy(true)
    const { data, error } = await request
    setBusy(false)
    if (error === undefined) return void onDone(data)
    if (!onRefused?.(error)) setRefusal(refusalOf(error))
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      {...(description && { description })}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('admin.cancel')}
          </Button>
          <Button type="submit" form={form} variant={danger ? 'danger' : 'primary'} loading={busy} disabled={disabled}>
            {action}
          </Button>
        </>
      }
    >
      <form id={form} noValidate className={styles.dialogForm} onSubmit={(event) => void submit(event)}>
        {children}
        {refusal !== null && <Alert kind="danger">{refusalText(refusal)}</Alert>}
      </form>
    </Dialog>
  )
}
