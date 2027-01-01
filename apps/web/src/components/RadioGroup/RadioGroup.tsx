import { useId } from 'react'
import styles from './RadioGroup.module.css'

type RadioGroupProps<Choice extends string> = {
  /** The question that the choices answer. */
  label: string
  choices: readonly {
    value: Choice
    label: string
    /** What follows from this choice. */
    hint?: string
  }[]
  value: Choice
  onChange: (value: Choice) => void
}

/** A question with a few answers, all in sight, of which one is chosen. Each can say what follows from it. */
export function RadioGroup<Choice extends string>({ label, choices, value, onChange }: RadioGroupProps<Choice>) {
  const id = useId()
  return (
    <fieldset className={styles.group}>
      <legend>{label}</legend>
      {choices.map((choice) => {
        const hintId = choice.hint === undefined ? undefined : `${id}-${choice.value}`
        return (
          <div key={choice.value}>
            <label className={styles.row}>
              <input
                type="radio"
                className={styles.input}
                name={id}
                value={choice.value}
                checked={choice.value === value}
                aria-describedby={hintId}
                onChange={() => onChange(choice.value)}
              />
              <span>{choice.label}</span>
            </label>
            {hintId !== undefined && (
              <p id={hintId} className={styles.hint}>
                {choice.hint}
              </p>
            )}
          </div>
        )
      })}
    </fieldset>
  )
}
