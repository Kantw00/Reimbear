import { useState } from 'react'
import { Checkbox } from '../../../components/index.ts'
import { Findings } from '../../../expenses/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './FindingsAndReasons.module.css'
import type { Expense } from './form.ts'
import { Reason } from './Reason.tsx'

type LostReceiptProps = {
  /** What the rule of the company says of it. */
  findings: Expense['findings']
  reason: string
  onReason: (text: string) => void
  /** Why the expense was not sent, about the receipt that is lost. */
  error: string | undefined
}

/** For an expense that needs a receipt: what its owner says when there is none. It stands where the receipt would be. */
export function LostReceipt({ findings, reason, onReason, error }: LostReceiptProps) {
  const { t } = useTranslation()
  // What was said the last time is proposed again.
  const [isLost, setLost] = useState(reason !== '')
  return (
    <div className={styles.found} data-field="receipt-required">
      <Findings findings={findings.map((finding) => ({ ...finding, explanation: null }))} />
      <Checkbox
        label={t('expenses.form.reasons.lost')}
        hint={t('expenses.form.reasons.copyFirst')}
        checked={isLost}
        error={isLost ? undefined : error}
        onChange={({ target }) => {
          setLost(target.checked)
          if (!target.checked) onReason('')
        }}
      />
      {isLost && <Reason kind="receipt-required" text={reason} onReason={onReason} error={error} />}
      <p role="status" className={styles.enough}>
        {isLost && reason.trim() !== '' && t('expenses.form.reasons.enough')}
      </p>
    </div>
  )
}
