import {
  formatAmount,
  formatFigures,
  isTwoAmounts,
  minorDigits,
  parsePlainAmount,
  plainAmount,
  type RegionalLocale,
} from '@reimbear/core'
import { type ComponentProps, useEffect, useEffectEvent, useId, useState } from 'react'
import { type FieldProps, FormField } from '../../components/index.ts'
import input from '../../components/TextField/TextField.module.css'
import { useLocale, useTranslation } from '../../i18n/index.ts'
import styles from './AmountField.module.css'
import { AmountQuestion, isAtQuestion } from './AmountQuestion.tsx'
import { type TypedAmount, useReadAmount } from './useReadAmount.ts'

/** What the message shows when nothing could be read. */
const EXAMPLE = 128_425

type AmountFieldProps = FieldProps & {
  /** An ISO 4217 code. When it changes, what was typed is read again. */
  currency: string
  /** In the smallest unit of the currency. */
  value: number | null
  /** Called at each key, with null while what is typed is not an amount of this currency. */
  onChange: (value: number | null) => void
  /**
   * Called when the field begins to ask which of two amounts is meant, and when it no longer does. Its value is null
   * meanwhile. For a form in which an empty field means something: it must not take this one for empty.
   */
  onAsk?: ((isAsking: boolean) => void) | undefined
  /** Called once the person leaves the field, unless it still asks which amount is meant. */
  onBlur?: (() => void) | undefined
} & Pick<ComponentProps<'input'>, 'name' | 'disabled' | 'required' | 'ref'>

/** An amount as a person writes one, without grouping and with the decimal mark of the locale. */
function writeAmount(amount: number | null, currency: string, locale: RegionalLocale): string {
  return amount === null ? '' : formatFigures(amount, currency, locale, { grouped: false })
}

const plain = (amount: number | null, currency: string) => (amount === null ? null : plainAmount(amount, currency))
const amountOf = (read: TypedAmount) => (typeof read === 'number' ? read : null)

/**
 * A field for an amount, typed as in any of the four languages. Under it stands what was understood, so that `1.284`
 * surprises nobody. What cannot be read is said once the person leaves the field, not while they type. What can mean two
 * amounts is asked at once.
 */
export function AmountField({
  label,
  hint,
  error,
  optional,
  hideLabel,
  className,
  currency,
  value,
  onChange,
  onAsk,
  onBlur,
  ...rest
}: AmountFieldProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const readAmount = useReadAmount()
  const understoodId = useId()
  const questionId = useId()
  const [text, setText] = useState(() => writeAmount(value, currency, locale))
  /**
   * What the text means, as a decimal text, where nobody has to guess: this field wrote it, or the person was asked.
   * Null once something else is typed.
   */
  const [meant, setMeant] = useState(() => plain(value, currency))
  /** What the form was told last. Another value comes from elsewhere, such as the reading of a receipt. */
  const [told, setTold] = useState(value)
  const [left, setLeft] = useState(false)
  const write = (amount: number | null) => {
    setTold(amount)
    setText(writeAmount(amount, currency, locale))
    setMeant(plain(amount, currency))
  }
  if (value !== told) write(value)

  const read = meant === null ? readAmount(text, currency) : parsePlainAmount(meant, currency)
  const amount = amountOf(read)
  const between = isTwoAmounts(read) ? read : null
  const isAsking = between !== null
  const tell = (next: number | null) => {
    if (next === told) return
    setTold(next)
    onChange(next)
  }
  const readAgain = useEffectEvent(() => tell(amount))
  // biome-ignore lint/correctness/useExhaustiveDependencies: what is there is read again in another currency
  useEffect(() => readAgain(), [currency])

  const sayAsking = useEffectEvent((is: boolean) => onAsk?.(is))
  useEffect(() => {
    if (!isAsking) return
    sayAsking(true)
    return () => sayAsking(false)
  }, [isAsking])

  const example = writeAmount(minorDigits(currency) === 0 ? 1284 : EXAMPLE, currency, locale)
  function problem(): string | undefined {
    // Whatever the form says of an empty field, this one is not empty.
    if (isAsking && (left || error !== undefined)) return t('expenses.parts.amount.unanswered', { text: text.trim() })
    if (error !== undefined) return error
    if (!left || amount !== null || isAsking || text.trim() === '') return undefined
    return t(`expenses.parts.amount.${read === 'negative' ? 'negative' : 'unclear'}`, { currency, example })
  }
  const leave = (next: EventTarget | null) => {
    if (isAtQuestion(questionId, next)) return
    setLeft(true)
    if (!isAsking) onBlur?.()
  }
  return (
    <FormField
      label={label}
      hint={hint}
      error={problem()}
      optional={optional}
      hideLabel={hideLabel}
      className={className}
    >
      {(control) => (
        <>
          <input
            {...rest}
            {...control}
            aria-describedby={
              [control['aria-describedby'], amount !== null && understoodId].filter(Boolean).join(' ') || undefined
            }
            type="text"
            inputMode="decimal"
            autoComplete="off"
            data-asks={isAsking || undefined}
            value={text}
            className={input.input}
            onChange={(event) => {
              setText(event.target.value)
              setMeant(null)
              setLeft(false)
              tell(amountOf(readAmount(event.target.value, currency)))
            }}
            onBlur={(event) => leave(event.relatedTarget)}
          />
          {amount !== null && (
            <p id={understoodId} className={styles.understood}>
              {t('expenses.parts.amount.understood', { amount: formatAmount(amount, currency, locale) })}
            </p>
          )}
          <AmountQuestion
            id={questionId}
            onLeave={(next) => next !== document.getElementById(control.id) && leave(next)}
            between={between}
            currency={currency}
            onAnswer={(answer) => {
              write(answer)
              setLeft(false)
              onChange(answer)
              // The answers go away, and the focus with them.
              document.getElementById(control.id)?.focus()
            }}
          />
        </>
      )}
    </FormField>
  )
}
