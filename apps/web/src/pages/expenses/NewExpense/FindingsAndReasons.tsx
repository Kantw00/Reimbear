import { Findings } from '../../../expenses/index.ts'
import styles from './FindingsAndReasons.module.css'
import type { Expense } from './form.ts'
import { Reason } from './Reason.tsx'
import type { Explained } from './reasons.ts'

type FindingsAndReasonsProps = {
  findings: Expense['findings']
  /** The rules that ask for a reason, when the expense is sent from here. */
  asked: readonly Explained[]
  reasonFor: (kind: Explained) => string
  onReason: (kind: Explained, text: string) => void
}

/** What the rules of the company say of the expense, and what its owner answers. */
export function FindingsAndReasons({ findings, asked, reasonFor, onReason }: FindingsAndReasonsProps) {
  // What was said the last time stands in the field where it can be changed, and not above it too.
  const shown = findings.map((finding) =>
    asked.some((kind) => kind === finding.kind) ? { ...finding, explanation: null } : finding,
  )
  return (
    <div className={styles.found}>
      <Findings findings={shown} />
      {asked
        .filter((kind) => kind !== 'receipt-required')
        .map((kind) => (
          <Reason key={kind} kind={kind} text={reasonFor(kind)} onReason={(text) => onReason(kind, text)} />
        ))}
    </div>
  )
}
