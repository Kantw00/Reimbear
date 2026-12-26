import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { TextField } from './TextField.tsx'

test('a text field takes what is typed under its label', async () => {
  const onChange = vi.fn()
  const user = userEvent.setup()
  render(<TextField label="Email address" type="email" name="email" autoComplete="email" onChange={onChange} />)

  const input = screen.getByLabelText('Email address')
  await user.type(input, 'mia@example.com')
  expect(input).toHaveValue('mia@example.com')
  expect(input).toHaveAttribute('type', 'email')
  expect(input).toHaveAttribute('name', 'email')
  expect(input).toHaveAttribute('autocomplete', 'email')
  expect(onChange).toHaveBeenCalledTimes('mia@example.com'.length)
})

test('a text field is a plain text input unless a type is given', () => {
  render(<TextField label="Company name" />)
  expect(screen.getByRole('textbox', { name: 'Company name' })).toHaveAttribute('type', 'text')
})

test('the hint and the error describe the input', () => {
  render(
    <TextField
      label="Email address"
      hint="We send the invitation to this address."
      error="Enter an email address, for example mia@example.com."
    />,
  )
  const input = screen.getByLabelText('Email address')
  expect(input).toBeInvalid()
  expect(input).toHaveAccessibleDescription(
    'We send the invitation to this address. Enter an email address, for example mia@example.com.',
  )
  expect(screen.getByRole('alert')).toHaveTextContent('Enter an email address, for example mia@example.com.')
})

test('a disabled text field cannot be typed in', async () => {
  const user = userEvent.setup()
  render(<TextField label="Email address" defaultValue="mia@example.com" disabled />)
  await user.type(screen.getByLabelText('Email address'), 'x')
  expect(screen.getByLabelText('Email address')).toBeDisabled()
  expect(screen.getByLabelText('Email address')).toHaveValue('mia@example.com')
})

test('the caller can reach the input', () => {
  const ref = { current: null as HTMLInputElement | null }
  render(<TextField label="Email address" ref={ref} />)
  expect(ref.current).toBe(screen.getByLabelText('Email address'))
})

test('a text field passes the accessibility rules in each state', async () => {
  const { container } = render(
    <>
      <TextField label="Company name" />
      <TextField label="Email address" type="email" hint="We send the invitation to this address." />
      <TextField label="Cost centre" optional defaultValue="4200" />
      <TextField label="Email address" error="Enter an email address, for example mia@example.com." />
      <TextField label="Company name" disabled />
      <TextField label="Search" type="search" hideLabel />
    </>,
  )
  expect(await axeViolations(container)).toEqual([])
})
