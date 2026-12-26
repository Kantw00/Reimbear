import { useState } from 'react'
import { classNames } from '../classNames.ts'
import { type FieldProps, FormField } from '../FormField/FormField.tsx'
import styles from './CodeField.module.css'

type CodeFieldProps = FieldProps & {
  /** The number of digits of a code. */
  length?: number
  /** The digits, when the caller holds them. Without it, the field holds them itself. */
  value?: string
  defaultValue?: string
  /** Called with the digits each time they change. */
  onChange?: (code: string) => void
  /** Called once with the whole code when its last digit arrives, for a form that sends itself. */
  onComplete?: (code: string) => void
  name?: string
  disabled?: boolean
  autoFocus?: boolean
}

function digitsOf(text: string, length: number): string {
  return text.replace(/\D/g, '').slice(0, length)
}

/**
 * The field for a one-time code, shown as one cell per digit. Only digits get in. A pasted code replaces what was
 * there, whatever stands around its digits, as in "123 456".
 */
export function CodeField({
  label,
  hint,
  error,
  optional,
  hideLabel,
  className,
  length = 6,
  value,
  defaultValue = '',
  onChange,
  onComplete,
  disabled = false,
  ...input
}: CodeFieldProps) {
  const [held, setHeld] = useState(() => digitsOf(defaultValue, length))
  const [focused, setFocused] = useState(false)
  const code = value === undefined ? held : digitsOf(value, length)
  const active = focused ? Math.min(code.length, length - 1) : -1

  function change(next: string) {
    if (next === code) return
    setHeld(next)
    onChange?.(next)
    if (next.length === length) onComplete?.(next)
  }

  return (
    <FormField label={label} hint={hint} error={error} optional={optional} hideLabel={hideLabel} className={className}>
      {(control) => (
        <div className={classNames(styles.code, error && styles.invalid, disabled && styles.disabled)}>
          <div className={styles.cells} aria-hidden="true" data-testid="cells">
            {Array.from({ length }, (_, index) => (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: a cell is its position
                key={index}
                className={classNames(
                  styles.cell,
                  index < code.length && styles.filled,
                  index === active && styles.active,
                )}
              >
                {code[index]}
              </span>
            ))}
          </div>
          <input
            {...input}
            {...control}
            className={styles.input}
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoCorrect="off"
            spellCheck={false}
            disabled={disabled}
            value={code}
            onChange={(event) => change(digitsOf(event.target.value, length))}
            onPaste={(event) => {
              event.preventDefault()
              const pasted = digitsOf(event.clipboardData.getData('text'), length)
              if (pasted !== '') change(pasted)
            }}
            // The caret stays after the last digit, where the cells show it.
            onSelect={({ currentTarget: field }) => {
              const end = field.value.length
              if (field.selectionStart !== end || field.selectionEnd !== end) field.setSelectionRange(end, end)
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
          />
        </div>
      )}
    </FormField>
  )
}
