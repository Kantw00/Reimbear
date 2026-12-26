import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { i18n } from '../../i18n/index.ts'
import { PasswordField } from './PasswordField.tsx'

test('the password is hidden until the person asks to see it', async () => {
  const user = userEvent.setup()
  render(<PasswordField label="Password" />)
  const input = screen.getByLabelText('Password')
  await user.type(input, 'correct horse')
  expect(input).toHaveAttribute('type', 'password')

  await user.click(screen.getByRole('button', { name: 'Show password' }))
  expect(input).toHaveAttribute('type', 'text')
  expect(input).toHaveValue('correct horse')

  await user.click(screen.getByRole('button', { name: 'Hide password' }))
  expect(input).toHaveAttribute('type', 'password')
  expect(input).toHaveValue('correct horse')
})

test('the button that shows the password is reached with the keyboard and does not submit the form', async () => {
  const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault())
  const user = userEvent.setup()
  render(
    <form onSubmit={onSubmit}>
      <PasswordField label="Password" />
    </form>,
  )

  await user.tab()
  expect(screen.getByLabelText('Password')).toHaveFocus()
  await user.tab()
  expect(screen.getByRole('button', { name: 'Show password' })).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(screen.getByRole('button', { name: 'Hide password' })).toHaveFocus()
  expect(onSubmit).not.toHaveBeenCalled()
})

test('a password manager is told which password this is', () => {
  const { rerender } = render(<PasswordField label="Password" />)
  expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'current-password')
  rerender(<PasswordField label="Password" autoComplete="new-password" />)
  expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'new-password')
})

test('the error describes the input', () => {
  render(<PasswordField label="Password" error="Enter your password." />)
  expect(screen.getByLabelText('Password')).toBeInvalid()
  expect(screen.getByLabelText('Password')).toHaveAccessibleDescription('Enter your password.')
})

test('a disabled password field cannot be revealed', () => {
  render(<PasswordField label="Password" disabled />)
  expect(screen.getByLabelText('Password')).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Show password' })).toBeDisabled()
})

test('the button follows the language', async () => {
  await i18n.changeLanguage('fr')
  render(<PasswordField label="Mot de passe" />)
  expect(screen.getByRole('button', { name: 'Afficher le mot de passe' })).toBeInTheDocument()
})

test('a password field passes the accessibility rules in each state', async () => {
  const user = userEvent.setup()
  const { container } = render(
    <>
      <PasswordField label="Password" />
      <PasswordField label="New password" autoComplete="new-password" hint="At least 12 characters." />
      <PasswordField label="Current password" error="Enter your password." />
      <PasswordField label="Old password" disabled />
    </>,
  )
  expect(await axeViolations(container)).toEqual([])
  await user.click(screen.getAllByRole('button', { name: 'Show password' })[0] as HTMLElement)
  expect(await axeViolations(container)).toEqual([])
})
