import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { expect, test, vi } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { DateField } from './DateField.tsx'

function Form({ start = null, onChange }: { start?: string | null; onChange?: (value: string | null) => void }) {
  const [value, setValue] = useState(start)
  return (
    <DateField
      label="Date"
      hint="As printed on the receipt."
      max="2026-12-26"
      value={value}
      onChange={(next) => {
        setValue(next)
        onChange?.(next)
      }}
    />
  )
}

test('it gives a day, and nothing when it is emptied', () => {
  const onChange = vi.fn()
  render(<Form start="2026-12-24" onChange={onChange} />)
  const field = screen.getByLabelText('Date')
  expect(field).toHaveValue('2026-12-24')
  expect(field).toHaveAttribute('max', '2026-12-26')
  fireEvent.change(field, { target: { value: '2026-12-02' } })
  expect(onChange).toHaveBeenLastCalledWith('2026-12-02')
  fireEvent.change(field, { target: { value: '' } })
  expect(onChange).toHaveBeenLastCalledWith(null)
})

test('a date that is only half typed is said to be incomplete when the person leaves it', () => {
  render(<Form />)
  const field = screen.getByLabelText<HTMLInputElement>('Date')
  // The browser gives no value for "24.12.", and says that it could not read what is there.
  let halfTyped = true
  Object.defineProperty(field, 'validity', { get: () => ({ badInput: halfTyped }) })
  fireEvent.blur(field)
  expect(field).toBeInvalid()
  expect(screen.getByRole('alert')).toHaveTextContent('This date is not complete.')
  halfTyped = false
  fireEvent.change(field, { target: { value: '2026-12-24' } })
  expect(screen.getByRole('alert')).toBeEmptyDOMElement()
})

test('a date that comes from elsewhere takes the place of the half typed one, and of its message', () => {
  const field = () => screen.getByLabelText<HTMLInputElement>('Date')
  const show = (value: string | null) => <DateField label="Date" value={value} onChange={() => {}} />
  const { rerender } = render(show(null))
  Object.defineProperty(field(), 'validity', { get: () => ({ badInput: field().value === '' }) })
  fireEvent.blur(field())
  expect(field()).toBeInvalid()
  // The same value again is no news: what is half typed is still there.
  rerender(show(null))
  expect(field()).toBeInvalid()
  rerender(show('2026-12-24'))
  expect(field()).toHaveValue('2026-12-24')
  expect(field()).toBeValid()
  expect(screen.getByRole('alert')).toBeEmptyDOMElement()
  // The message does not come back with an empty field.
  rerender(show(null))
  expect(field()).toHaveValue('')
  expect(screen.getByRole('alert')).toBeEmptyDOMElement()
})

test('it passes the accessibility rules', async () => {
  const { container } = render(<Form start="2026-12-24" />)
  expect(screen.getByLabelText('Date')).toHaveAccessibleDescription('As printed on the receipt.')
  expect(await axeViolations(container)).toEqual([])
})
