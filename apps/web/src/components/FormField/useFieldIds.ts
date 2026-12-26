import { useId } from 'react'

/** What ties a control to its label, its hint and its error. Spread it onto the control. */
export type ControlProps = {
  id: string
  'aria-describedby': string | undefined
  'aria-invalid': true | undefined
}

/**
 * The identifiers that tie a control to its hint and its error. A screen reader reads the hint, then the error, after
 * the label of the control.
 */
export function useFieldIds(hint: string | undefined, error: string | undefined) {
  const id = useId()
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const control: ControlProps = {
    id,
    'aria-describedby': [hint && hintId, error && errorId].filter(Boolean).join(' ') || undefined,
    'aria-invalid': error ? true : undefined,
  }
  return { control, hintId, errorId }
}
