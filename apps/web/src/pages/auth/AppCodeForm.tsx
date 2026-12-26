import { type ReactNode, useEffect, useRef } from 'react'
import { flushSync } from 'react-dom'
import { CodeField, Spinner } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import styles from './auth.module.css'
import { Form } from './Form.tsx'
import { useRefusalText } from './refusals.ts'
import { type SendCode, useCodeStep } from './useCodeStep.ts'

const LENGTH = 6

type AppCodeFormProps = {
  /** Sends the code, and answers with the error of the request, if there is one. */
  send: SendCode
  /** What to do when the code is wrong. */
  wrongCode: string
  /** What stands under the field after a wrong code, when typing another one may not be enough. */
  afterWrongCode?: ReactNode
  hint?: string
  hideLabel?: boolean
  /** The field takes the focus when the screen opens, where it is the only thing to do. */
  autoFocus?: boolean
  /** What stands under the field while nothing is being sent. */
  children?: ReactNode
}

/** The code of the authenticator app. It is sent as soon as it is complete, and with the Enter key after a failure. */
export function AppCodeForm(props: AppCodeFormProps) {
  const { send, wrongCode, afterWrongCode, hint, hideLabel, autoFocus = false, children } = props
  const { t } = useTranslation()
  const refusalText = useRefusalText()
  const { code, setCode, checking, refusal, refused, submit } = useCodeStep(send)
  const place = useRef<HTMLDivElement>(null)

  // The field is full of a refused code, and would drop the digits of the next one. It is emptied before the browser
  // puts the first of them in.
  const startsOver = refusal !== null && code.length === LENGTH
  useEffect(() => {
    const field = place.current
    if (!startsOver || !field) return
    const empty = ({ data }: InputEvent) => {
      if (/\d/.test(data ?? '')) flushSync(() => setCode(''))
    }
    field.addEventListener('beforeinput', empty)
    return () => field.removeEventListener('beforeinput', empty)
  }, [startsOver, setCode])

  const isWrong = refusal?.code === 'INVALID_CODE'
  return (
    <Form
      refusal={refusal && !isWrong ? refusalText(refusal) : null}
      onSubmit={() => {
        if (code.length === LENGTH) void submit(code)
      }}
    >
      <div ref={place}>
        <CodeField
          // After a refusal it is a new field, which takes the focus that the other one lost while it was disabled.
          key={refused}
          autoFocus={autoFocus || refused > 0}
          label={t('auth.code')}
          hint={hint}
          hideLabel={hideLabel}
          length={LENGTH}
          value={code}
          error={isWrong ? wrongCode : undefined}
          disabled={checking}
          onChange={setCode}
          onComplete={(complete) => void submit(complete)}
        />
      </div>
      {checking ? (
        <p role="status" className={styles.waiting}>
          <Spinner decorative />
          {t('auth.secondFactor.checking')}
        </p>
      ) : (
        <>
          {isWrong && afterWrongCode}
          {children}
        </>
      )}
    </Form>
  )
}
