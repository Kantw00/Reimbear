import { formatAmount, minorDigits, parseAmount } from '@reimbear/core'
import { type ComponentProps, useEffect, useEffectEvent, useId, useState } from 'react'
import { type FieldProps, FormField } from '../../components/index.ts'
import input from '../../components/TextField/TextField.module.css'
import { useTranslation } from '../../i18n/index.ts'
import styles from './AmountField.module.css'

/** What the message shows when nothing could be read. */
const EXAMPLE = 128_425

type AmountFieldProps = FieldProps & {
  /** An ISO 4217 code. When it changes, what was typed is read again. */
  currency: string
  /** In the smallest unit of the currency. */
  value: number | null
  /** Called at each key, with null while what is typed is not an amount of this currency. */
  onChange: (value: number | null) => void
} & Pick<ComponentProps<'input'>, 'name' | 'disabled' | 'required' | 'onBlur' | 'ref'>

/** An amount as a person writes one, without grouping and with the decimal mark of the language. */
function writeAmount(amount: number | null, currency: string, language: string): string {
  if (amount === null) return ''
  const digits = minorDigits(currency)
  const figures = String(Math.abs(amount)).padStart(digits + 1, '0')
  const sign = amount < 0 ? '-' : ''
  if (digits === 0) return sign + figures
  const mark = new Intl.NumberFormat(language).formatToParts(1.5).find(({ type }) => type === 'decimal')?.value ?? '.'
  return `${sign}${figures.slice(0, -digits)}${mark}${figures.slice(-digits)}`
}

/**
 * A field for an amount, typed as in any of the four languages. Under it stands what was understood, so that `1.284`
 * surprises nobody. What cannot be read is said once the person leaves the field, not while they type.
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
  onBlur,
  ...rest
}: AmountFieldProps) {
  const { t, i18n } = useTranslation()
  const understoodId = useId()
  const [text, setText] = useState(() => writeAmount(value, currency, i18n.language))
  /** What the form was told last. Another value comes from elsewhere, such as the reading of a receipt. */
  const [told, setTold] = useState(value)
  const [left, setLeft] = useState(false)
  if (value !== told) {
    setTold(value)
    setText(writeAmount(value, currency, i18n.language))
  }

  const amount = parseAmount(text, currency)
  const tell = (next: number | null) => {
    if (next === told) return
    setTold(next)
    onChange(next)
  }
  const readAgain = useEffectEvent((as: string) => tell(parseAmount(text, as)))
  useEffect(() => readAgain(currency), [currency])

  const isUnclear = left && amount === null && text.trim() !== ''
  const example = writeAmount(minorDigits(currency) === 0 ? 1284 : EXAMPLE, currency, i18n.language)
  return (
    <FormField
      label={label}
      hint={hint}
      error={error ?? (isUnclear ? t('expenses.parts.amount.unclear', { currency, example }) : undefined)}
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
            value={text}
            className={input.input}
            onChange={(event) => {
              setText(event.target.value)
              setLeft(false)
              tell(parseAmount(event.target.value, currency))
            }}
            onBlur={(event) => {
              setLeft(true)
              onBlur?.(event)
            }}
          />
          {amount !== null && (
            <p id={understoodId} className={styles.understood}>
              {t('expenses.parts.amount.understood', { amount: formatAmount(amount, currency, i18n.language) })}
            </p>
          )}
        </>
      )}
    </FormField>
  )
}
