import { FormField } from '../../../components/index.ts'
import input from '../../../components/TextField/TextField.module.css'
import { isOfPolicy, type PolicyKind } from '../../../expenses/policy/answer.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './FindingsAndReasons.module.css'
import type { Explained } from './reasons.ts'

/** As long as the server takes. */
const REASON_LENGTH = 500

const WHY = { 'policy-amount': 'amount', 'policy-booking': 'booking' } as const satisfies Record<PolicyKind, string>

type ReasonProps = {
  kind: Explained
  text: string
  onReason: (text: string) => void
  /** Who reads it, by name, where that is known and said. */
  reader?: string | null
  error?: string | undefined
}

/** A field for what the person says of one thing that a rule found. */
export function Reason({ kind, text, onReason, reader = null, error }: ReasonProps) {
  const { t } = useTranslation()
  const isLost = kind === 'receipt-required'
  const [label, hint] = isOfPolicy(kind)
    ? [
        t(`policy.form.why.${WHY[kind]}`),
        reader === null ? t('policy.form.why.readByOne') : t('policy.form.why.read', { name: reader }),
      ]
    : [t(`expenses.form.reasons.${kind}`), t(isLost ? 'expenses.form.reasons.lostHint' : 'expenses.form.reasons.hint')]
  return (
    <FormField label={label} hint={hint} optional={!isLost} error={error}>
      {(control) => (
        <textarea
          {...control}
          rows={isOfPolicy(kind) ? 3 : 2}
          maxLength={REASON_LENGTH}
          className={`${input.input} ${styles.area}`}
          value={text}
          onChange={({ target }) => onReason(target.value)}
        />
      )}
    </FormField>
  )
}
