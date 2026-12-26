import { type ReactNode, useEffect, useRef } from 'react'
import { classNames } from '../../components/classNames.ts'
import { Alert } from '../../components/index.ts'
import styles from './auth.module.css'

type FormProps = {
  /** Called with the `name` of the button that was pressed, or an empty text. */
  onSubmit: (button: string) => void
  /** What was refused, in words, when it is not about one field. */
  refusal?: string | null
  /** Sets the fields closer together. */
  compact?: boolean
  children: ReactNode
}

/**
 * A form of the screens before sign-in. The fields say what is wrong with them, not the browser. When a form that was
 * sent comes back, the person is taken to what is wrong: the first field that says so, or else the refusal at the top.
 */
export function Form({ onSubmit, refusal = null, compact = false, children }: FormProps) {
  const form = useRef<HTMLFormElement>(null)
  const top = useRef<HTMLDivElement>(null)
  const sent = useRef(false)
  useEffect(() => {
    if (!sent.current) return
    const field = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')
    if (!field && refusal === null) return
    sent.current = false
    if (field) field.focus()
    // On a long form the button is far below. The test environment lays nothing out, and cannot scroll.
    else top.current?.scrollIntoView?.({ block: 'nearest' })
  })
  return (
    <form
      ref={form}
      noValidate
      className={classNames(styles.form, compact && styles.compact)}
      onSubmit={(event) => {
        event.preventDefault()
        sent.current = true
        const { submitter } = event.nativeEvent as SubmitEvent
        onSubmit(submitter?.getAttribute('name') ?? '')
      }}
    >
      {refusal !== null && (
        <div ref={top}>
          <Alert kind="danger">{refusal}</Alert>
        </div>
      )}
      {children}
    </form>
  )
}
