import type { Distance, DistanceUnit } from '@reimbear/core'
import { type Ref, useId, useState } from 'react'
import { TextField } from '../../../components/index.ts'
import { isAtQuestion, Question } from '../../../expenses/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { choiceText, type TwoDistances } from './distance.ts'

type DistanceFieldProps = {
  ref: Ref<HTMLInputElement>
  unit: DistanceUnit
  text: string
  onType: (text: string) => void
  /** What the text can mean while nobody has said which one. */
  between: TwoDistances | null
  onAnswer: (distance: Distance) => void
  /** What the form says of a field without a distance. */
  error: string | undefined
}

/** The distance as it is typed. Like an amount, one that can mean two is asked about at once. */
export function DistanceField({ ref, unit, text, onType, between, onAnswer, error }: DistanceFieldProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const questionId = useId()
  const [left, setLeft] = useState(false)
  // Whatever the form says of a missing distance, something was typed here.
  const isUnanswered = between !== null && (left || error !== undefined)
  const leave = (next: EventTarget | null) => {
    if (!isAtQuestion(questionId, next)) setLeft(true)
  }
  const answers =
    between &&
    [between.decimals, between.thousands].map((answer) => ({ answer, text: choiceText(answer, unit, locale) }))
  return (
    <div>
      <TextField
        ref={ref}
        label={t(`expenses.mileage.fields.${unit === 'mile' ? 'distanceInMiles' : 'distance'}`)}
        error={isUnanswered ? t('expenses.mileage.asked.unanswered', { text: text.trim() }) : error}
        inputMode="decimal"
        autoComplete="off"
        value={text}
        onChange={(event) => {
          setLeft(false)
          onType(event.target.value)
        }}
        onBlur={(event) => leave(event.relatedTarget)}
      />
      <Question
        id={questionId}
        question={t('expenses.mileage.asked.which')}
        answers={answers}
        onLeave={leave}
        onAnswer={(distance) => {
          setLeft(false)
          onAnswer(distance)
        }}
      />
    </div>
  )
}
