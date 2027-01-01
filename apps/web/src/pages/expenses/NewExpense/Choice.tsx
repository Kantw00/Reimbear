import { useId } from 'react'
import { FieldError } from '../../../components/FormField/FieldError.tsx'
import styles from './Choice.module.css'

type ChoiceProps<Value extends string> = {
  legend: string
  options: readonly { value: Value; label: string }[]
  /** Null as long as nobody chose. */
  value: Value | null
  onChange: (value: Value) => void
  error: string | undefined
}

/** One of two or three short answers, side by side. */
export function Choice<Value extends string>({ legend, options, value, onChange, error }: ChoiceProps<Value>) {
  const id = useId()
  return (
    <fieldset className={styles.choice} aria-describedby={error ? `${id}-error` : undefined}>
      <legend>{legend}</legend>
      <div className={styles.parts} data-wrong={error ? true : undefined}>
        {options.map((option) => (
          <label key={option.value}>
            <input type="radio" name={id} checked={option.value === value} onChange={() => onChange(option.value)} />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </fieldset>
  )
}
