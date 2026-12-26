import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, test, vi } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { CodeField } from './CodeField.tsx'

const LABEL = 'Verification code'

/** The digits on screen, cell by cell. */
function cells(): string[] {
  const group = screen.getByTestId('cells')
  return [...group.children].map((cell) => cell.textContent)
}

test('the code is one field that a phone or a password manager can fill', () => {
  render(<CodeField label={LABEL} />)
  const input = screen.getByRole('textbox', { name: LABEL })
  expect(input).toHaveAttribute('autocomplete', 'one-time-code')
  expect(input).toHaveAttribute('inputmode', 'numeric')
  expect(screen.getAllByRole('textbox')).toHaveLength(1)
  expect(cells()).toEqual(['', '', '', '', '', ''])
})

test('typed digits fill the cells, and nothing else gets in', async () => {
  const onChange = vi.fn()
  const user = userEvent.setup()
  render(<CodeField label={LABEL} onChange={onChange} />)

  await user.type(screen.getByLabelText(LABEL), '12a 3')
  expect(screen.getByLabelText(LABEL)).toHaveValue('123')
  expect(cells()).toEqual(['1', '2', '3', '', '', ''])
  expect(onChange).toHaveBeenLastCalledWith('123')

  await user.keyboard('{Backspace}')
  expect(cells()).toEqual(['1', '2', '', '', '', ''])
})

test('the code field accepts a pasted code', async () => {
  const onChange = vi.fn()
  const onComplete = vi.fn()
  const user = userEvent.setup()
  render(<CodeField label={LABEL} onChange={onChange} onComplete={onComplete} />)

  await user.click(screen.getByLabelText(LABEL))
  await user.paste('123 456')
  expect(screen.getByLabelText(LABEL)).toHaveValue('123456')
  expect(cells()).toEqual(['1', '2', '3', '4', '5', '6'])
  expect(onChange).toHaveBeenLastCalledWith('123456')
  expect(onComplete).toHaveBeenCalledExactlyOnceWith('123456')
})

test('a pasted code replaces what was there, and only its first six digits count', async () => {
  const user = userEvent.setup()
  render(<CodeField label={LABEL} defaultValue="999999" />)

  await user.click(screen.getByLabelText(LABEL))
  await user.paste('Your code is 246-810-99.')
  expect(screen.getByLabelText(LABEL)).toHaveValue('246810')
})

test('a paste without a digit changes nothing', async () => {
  const user = userEvent.setup()
  render(<CodeField label={LABEL} defaultValue="12" />)

  await user.click(screen.getByLabelText(LABEL))
  await user.paste('no code here')
  expect(screen.getByLabelText(LABEL)).toHaveValue('12')
})

test('the caller is told once when the last digit is typed', async () => {
  const onComplete = vi.fn()
  const user = userEvent.setup()
  render(<CodeField label={LABEL} onComplete={onComplete} />)

  await user.type(screen.getByLabelText(LABEL), '12345')
  expect(onComplete).not.toHaveBeenCalled()
  await user.keyboard('67')
  expect(screen.getByLabelText(LABEL)).toHaveValue('123456')
  expect(onComplete).toHaveBeenCalledExactlyOnceWith('123456')
})

function HeldCodeField() {
  const [code, setCode] = useState('')
  return (
    <>
      <CodeField label={LABEL} value={code} onChange={setCode} />
      <button type="button" onClick={() => setCode('')}>
        Clear
      </button>
    </>
  )
}

test('the caller can hold the value', async () => {
  const user = userEvent.setup()
  render(<HeldCodeField />)

  await user.type(screen.getByLabelText(LABEL), '4821')
  expect(cells()).toEqual(['4', '8', '2', '1', '', ''])
  await user.click(screen.getByRole('button', { name: 'Clear' }))
  expect(screen.getByLabelText(LABEL)).toHaveValue('')
  expect(cells()).toEqual(['', '', '', '', '', ''])
})

test('the cells are a picture of the field and are hidden from screen readers', () => {
  render(<CodeField label={LABEL} defaultValue="123" />)
  expect(screen.getByTestId('cells')).toHaveAttribute('aria-hidden', 'true')
  expect(within(screen.getByTestId('cells')).queryByRole('textbox')).toBeNull()
})

test('the hint and the error describe the input', () => {
  render(
    <CodeField
      label={LABEL}
      hint="Enter the 6-digit code from your authenticator app."
      error="This code is not valid. Enter the newest code from your app."
    />,
  )
  expect(screen.getByLabelText(LABEL)).toBeInvalid()
  expect(screen.getByLabelText(LABEL)).toHaveAccessibleDescription(
    'Enter the 6-digit code from your authenticator app. This code is not valid. Enter the newest code from your app.',
  )
})

test('a disabled code field cannot be typed in', async () => {
  const user = userEvent.setup()
  render(<CodeField label={LABEL} disabled />)
  await user.type(screen.getByLabelText(LABEL), '1')
  expect(screen.getByLabelText(LABEL)).toBeDisabled()
  expect(screen.getByLabelText(LABEL)).toHaveValue('')
})

test('a code field passes the accessibility rules in each state', async () => {
  const { container } = render(
    <>
      <CodeField label="Code" />
      <CodeField
        label="Code from the app"
        hint="Enter the 6-digit code from your authenticator app."
        defaultValue="123"
      />
      <CodeField label="Code by email" error="This code is not valid." defaultValue="123456" />
      <CodeField label="Old code" disabled />
    </>,
  )
  expect(await axeViolations(container)).toEqual([])
})
