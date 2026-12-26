import { type ComponentProps, useState } from 'react'
import { type FieldProps, FormField } from '../../components/index.ts'
import input from '../../components/TextField/TextField.module.css'
import { useTranslation } from '../../i18n/index.ts'

type DateFieldProps = FieldProps & {
  /** `YYYY-MM-DD`, or null for none. */
  value: string | null
  onChange: (value: string | null) => void
} & Pick<ComponentProps<'input'>, 'name' | 'disabled' | 'required' | 'onBlur' | 'ref' | 'min' | 'max'>

/** A field for a day. The browser draws it, in the order that the person knows, with its calendar. */
export function DateField({
  label,
  hint,
  error,
  optional,
  hideLabel,
  className,
  value,
  onChange,
  onBlur,
  ...rest
}: DateFieldProps) {
  const { t } = useTranslation()
  // The browser gives a date that is half typed as no date at all: only its validity tells the two apart.
  const [isIncomplete, setIncomplete] = useState(false)
  /** The value shown last. Another one, such as the date read from a receipt, replaces what was half typed. */
  const [shown, setShown] = useState(value)
  if (value !== shown) {
    setShown(value)
    setIncomplete(false)
  }
  return (
    <FormField
      label={label}
      hint={hint}
      error={error ?? (isIncomplete ? t('expenses.parts.date.incomplete') : undefined)}
      optional={optional}
      hideLabel={hideLabel}
      className={className}
    >
      {(control) => (
        <input
          {...rest}
          {...control}
          type="date"
          value={value ?? ''}
          className={input.input}
          onChange={(event) => {
            setIncomplete(false)
            onChange(event.target.value || null)
          }}
          onBlur={(event) => {
            setIncomplete(event.target.validity.badInput)
            onBlur?.(event)
          }}
        />
      )}
    </FormField>
  )
}
