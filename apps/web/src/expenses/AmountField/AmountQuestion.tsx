import { formatAmount, type TwoAmounts } from '@reimbear/core'
import { type ReactNode, useId } from 'react'
import { classNames } from '../../components/classNames.ts'
import { useLocale, useTranslation } from '../../i18n/index.ts'
import styles from './AmountQuestion.module.css'

type AmountQuestionProps = {
  /** Of the place where the question appears, for `isAtQuestion`. */
  id: string
  /** What was typed can mean these. Null while there is nothing to ask. */
  between: TwoAmounts | null
  currency: string
  onAnswer: (amount: number) => void
  /** Called when the focus goes from an answer to somewhere outside the question. */
  onLeave?: ((next: EventTarget | null) => void) | undefined
  /** Called for the Escape key on an answer, where a field can be left as it was. */
  onCancel?: (() => void) | undefined
  className?: string | undefined
}

/**
 * Asks which of two amounts is meant, under the field where it was typed: `1,284` in dinars is 1.284 or 1284. The
 * answers are the next stops of the Tab key. The place for the question is always on the page, since a screen reader
 * announces what appears inside it.
 */
export function AmountQuestion({
  id,
  between,
  currency,
  onAnswer,
  onLeave,
  onCancel,
  className,
}: AmountQuestionProps): ReactNode {
  const { t } = useTranslation()
  const locale = useLocale()
  const questionId = useId()
  return (
    // Inside a sentence too, where no block can stand.
    <span id={id} aria-live="polite" className={styles.place}>
      {between !== null && (
        // biome-ignore lint/a11y/useSemanticElements: a fieldset cannot stand inside a sentence
        <span role="group" aria-labelledby={questionId} className={classNames(styles.question, className)}>
          <span id={questionId}>{t('expenses.parts.amount.which')}</span>
          <span className={styles.answers}>
            {[between.decimals, between.thousands].map((amount) => (
              <button
                key={amount}
                type="button"
                // The field keeps the focus, so that nothing on the page moves away under the pointer.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onAnswer(amount)}
                onBlur={({ relatedTarget: next }) => isAtQuestion(id, next) || onLeave?.(next)}
                onKeyDown={(event) => event.key === 'Escape' && onCancel?.()}
              >
                {formatAmount(amount, currency, locale)}
              </button>
            ))}
          </span>
        </span>
      )}
    </span>
  )
}

/** Whether the focus went to the answers of the question with this id. */
export const isAtQuestion = (id: string, next: EventTarget | null): boolean =>
  next instanceof Node && document.getElementById(id)?.contains(next) === true
