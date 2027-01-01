import { formatAmount, type TwoAmounts } from '@reimbear/core'
import { type ReactNode, useId } from 'react'
import { classNames } from '../../components/classNames.ts'
import { useLocale, useTranslation } from '../../i18n/index.ts'
import styles from './AmountQuestion.module.css'

type QuestionProps<Answer> = {
  /** Of the place where the question appears, for `isAtQuestion`. */
  id: string
  question: string
  /** What was typed can mean these. Null while there is nothing to ask. */
  answers: readonly { text: string; answer: Answer }[] | null
  onAnswer: (answer: Answer) => void
  /** Called when the focus goes from an answer to somewhere outside the question. */
  onLeave?: ((next: EventTarget | null) => void) | undefined
  /** Called for the Escape key on an answer, where a field can be left as it was. */
  onCancel?: (() => void) | undefined
  className?: string | undefined
}

/**
 * Asks which of two things is meant, under the field where it was typed. The answers are the next stops of the Tab key.
 * The place for the question is always on the page, since a screen reader announces what appears inside it.
 */
export function Question<Answer>({
  id,
  question,
  answers,
  onAnswer,
  onLeave,
  onCancel,
  className,
}: QuestionProps<Answer>): ReactNode {
  const questionId = useId()
  return (
    // Inside a sentence too, where no block can stand.
    <span id={id} aria-live="polite" className={styles.place}>
      {answers !== null && (
        // biome-ignore lint/a11y/useSemanticElements: a fieldset cannot stand inside a sentence
        <span role="group" aria-labelledby={questionId} className={classNames(styles.question, className)}>
          <span id={questionId}>{question}</span>
          <span className={styles.answers}>
            {answers.map(({ text, answer }) => (
              <button
                key={text}
                type="button"
                // The field keeps the focus, so that nothing on the page moves away under the pointer.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onAnswer(answer)}
                onBlur={({ relatedTarget: next }) => isAtQuestion(id, next) || onLeave?.(next)}
                onKeyDown={(event) => event.key === 'Escape' && onCancel?.()}
              >
                {text}
              </button>
            ))}
          </span>
        </span>
      )}
    </span>
  )
}

type AmountQuestionProps = Omit<QuestionProps<number>, 'question' | 'answers'> & {
  /** What was typed can mean these. Null while there is nothing to ask. */
  between: TwoAmounts | null
  currency: string
}

/** Asks which of two amounts is meant: `1,284` in dinars is 1.284 or 1284, and `12k` in kwachas is 12 or 12,000. */
export function AmountQuestion({ between, currency, ...rest }: AmountQuestionProps): ReactNode {
  const { t } = useTranslation()
  const locale = useLocale()
  const answers =
    between &&
    [between.decimals, between.thousands].map((answer) => ({ answer, text: formatAmount(answer, currency, locale) }))
  return <Question {...rest} question={t('expenses.parts.amount.which')} answers={answers} />
}

/** Whether the focus went to the answers of the question with this id. */
export const isAtQuestion = (id: string, next: EventTarget | null): boolean =>
  next instanceof Node && document.getElementById(id)?.contains(next) === true
