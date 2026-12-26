import { FormField } from '../../../components/index.ts'
import input from '../../../components/TextField/TextField.module.css'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './FindingsAndReasons.module.css'
import type { Explained } from './reasons.ts'

/** As long as the server takes. */
const REASON_LENGTH = 500

type ReasonProps = { kind: Explained; text: string; onReason: (text: string) => void; error?: string | undefined }

/** A field for what the person says of one thing that a rule found. */
export function Reason({ kind, text, onReason, error }: ReasonProps) {
  const { t } = useTranslation()
  const isLost = kind === 'receipt-required'
  return (
    <FormField
      label={t(`expenses.form.reasons.${kind}`)}
      hint={t(isLost ? 'expenses.form.reasons.lostHint' : 'expenses.form.reasons.hint')}
      optional={!isLost}
      error={error}
    >
      {(control) => (
        <textarea
          {...control}
          rows={2}
          maxLength={REASON_LENGTH}
          className={`${input.input} ${styles.area}`}
          value={text}
          onChange={({ target }) => onReason(target.value)}
        />
      )}
    </FormField>
  )
}
