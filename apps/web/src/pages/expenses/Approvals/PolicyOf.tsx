import { type FormEvent, useState } from 'react'
import { Avatar, Button } from '../../../components/index.ts'
import { type Above, aboveIn, isWithin, missingIn, type PolicyKind } from '../../../expenses/policy/answer.ts'
import { BookingSlip } from '../../../expenses/policy/BookingSlip.tsx'
import { SumSlip } from '../../../expenses/policy/SumSlip.tsx'
import { Unchecked } from '../../../expenses/policy/Unchecked.tsx'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './Approvals.module.css'
import own from './PolicyOf.module.css'
import type { SentExpense, SentFinding } from './reports.ts'
import { TextArea } from './TextArea.tsx'
import { nameOf, useWriting } from './writing.ts'

/** Whether the slip of an expense says what this finding says. */
export function isOnSlip({ policy }: SentExpense, { kind }: SentFinding): boolean {
  if (kind === 'policy-booking') return policy?.booking?.late === true
  return kind === 'policy-amount' && aboveIn(policy).length > 0
}

/** The name by which a manager speaks of somebody of their own. */
const firstNameOf = (name: string) => name.trim().split(/\s+/)[0] ?? name

type PolicyOfProps = {
  expense: SentExpense
  /** The currency of the company. */
  currency: string
  /** The name of whoever spent it. */
  owner: string
  isAlone: boolean
  onQuestion: ((text: string) => Promise<void>) | null
}

/**
 * What the policy says of an expense, for whoever approves: the sum that is above a limit, worked out, with what its
 * owner says of it. What only informs its owner is told to nobody else.
 */
export function PolicyOf({ expense, currency, owner, isAlone, onQuestion }: PolicyOfProps) {
  const { t } = useTranslation()
  const { day } = useWriting()
  const { policy, findings, spentOn } = expense
  if (policy === null) return null
  const missing = missingIn(policy)
  const slips = aboveIn(policy)
  const { booking } = policy

  /** One reason is given for all that is above. In a report, the question says which expense it is about. */
  const answer = (kind: PolicyKind, why: string) => {
    const text = findings.find((finding) => finding.kind === kind && finding.explanation)?.explanation
    const about = [nameOf(expense), spentOn && day(spentOn)].filter(Boolean).join(', ')
    const question = isAlone ? why : t('policy.approval.about', { what: about, question: why })
    return text ? (
      <Said by={owner} text={text} />
    ) : (
      <NoReason by={owner} question={question} isAlone={isAlone} onQuestion={onQuestion} />
    )
  }
  return (
    <>
      {slips.map((above, index) => (
        <SumSlip
          key={`${above.rule} ${above.limit.unit}`}
          above={above}
          expense={expense}
          currency={currency}
          heading="h3"
          exact
        >
          {index === 0 && answer('policy-amount', t(`policy.approval.why.${subjectOf(above)}`))}
        </SumSlip>
      ))}
      {booking?.late && (
        <BookingSlip booking={booking} expense={expense} heading="h3">
          {answer('policy-booking', t('policy.approval.why.booking'))}
        </BookingSlip>
      )}
      {missing.length > 0 && <Unchecked facts={missing} />}
      {isWithin(expense) && <p className={styles.quiet}>{t('policy.approval.within')}</p>}
    </>
  )
}

function subjectOf({ rule, limit: { unit } }: Above) {
  if (rule === 'hotels' || rule === 'limit') return rule
  return unit === 'day' ? 'day' : 'meals'
}

/** What the owner of the expense wrote on the slip. */
function Said({ by, text }: { by: string; text: string }) {
  const { t } = useTranslation()
  return (
    <figure className={own.reason}>
      <figcaption>
        <Avatar name={by} size="small" decorative />
        {t('policy.approval.says', { name: firstNameOf(by) })}
      </figcaption>
      <blockquote>{t('policy.approval.quoted', { text })}</blockquote>
    </figure>
  )
}

/** The answer bar covers the lower edge of a phone: the whole question, with its button, has to stand above it. */
const bringIntoView = (form: HTMLFormElement | null) => form?.scrollIntoView?.({ block: 'nearest' })

type NoReasonProps = Pick<PolicyOfProps, 'isAlone' | 'onQuestion'> & {
  by: string
  /** What is proposed to be asked. */
  question: string
}

/** Nothing was written: that is said, and the question is one press away. It sends the expense back, as a correction does. */
function NoReason({ by, question, isAlone, onQuestion }: NoReasonProps) {
  const { t } = useTranslation()
  const [text, setText] = useState<string | null>(null)
  const [isSending, setSending] = useState(false)
  const name = firstNameOf(by)

  async function send(event: FormEvent) {
    event.preventDefault()
    const asked = text?.trim()
    if (!asked || onQuestion === null || isSending) return
    setSending(true)
    // Once it has left, another one is open. What is refused is said above, and the question stays.
    await onQuestion(asked)
    setSending(false)
  }

  return (
    <div className={own.none} data-step={text === null ? 'told' : 'writing'}>
      <p className={own.who}>
        <Avatar name={by} size="small" decorative />
        <strong>{t('policy.approval.noReason', { name })}</strong>
      </p>
      {onQuestion !== null && text === null && (
        <Button variant="secondary" onClick={() => setText(question)}>
          {t('policy.approval.ask', { name })}
        </Button>
      )}
      {onQuestion !== null && text !== null && (
        <form ref={bringIntoView} onSubmit={send} noValidate>
          <TextArea
            label={t('policy.approval.question', { name })}
            hint={t(`approvals.${isAlone ? 'expenseAlone' : 'report'}.back`, { name })}
            rows={2}
            autoFocus
            maxLength={1000}
            value={text}
            onChange={({ target }) => setText(target.value)}
          />
          <Button type="submit" variant="secondary" loading={isSending} disabled={text.trim() === ''}>
            {t('policy.approval.send')}
          </Button>
        </form>
      )}
    </div>
  )
}
