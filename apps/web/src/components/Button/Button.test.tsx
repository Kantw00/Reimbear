import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { i18n } from '../../i18n/index.ts'
import { ApproveIcon } from '../../icons/index.ts'
import { Button } from './Button.tsx'

test('a button does what its label says when it is pressed', async () => {
  const onClick = vi.fn()
  const user = userEvent.setup()
  render(<Button onClick={onClick}>Submit report</Button>)

  await user.click(screen.getByRole('button', { name: 'Submit report' }))
  await user.keyboard('{Enter}')
  await user.keyboard(' ')
  expect(onClick).toHaveBeenCalledTimes(3)
})

test('a button does not submit a form unless it is asked to', async () => {
  const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault())
  const user = userEvent.setup()
  render(
    <form onSubmit={onSubmit}>
      <Button>Cancel</Button>
      <Button type="submit">Save</Button>
    </form>,
  )

  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(onSubmit).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(onSubmit).toHaveBeenCalledTimes(1)
})

test('a disabled button cannot be pressed', async () => {
  const onClick = vi.fn()
  const user = userEvent.setup()
  render(
    <Button disabled onClick={onClick}>
      Submit report
    </Button>,
  )

  await user.click(screen.getByRole('button'))
  expect(screen.getByRole('button')).toBeDisabled()
  expect(onClick).not.toHaveBeenCalled()
})

test('a loading button says so, keeps the focus and ignores presses', async () => {
  const onClick = vi.fn()
  const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault())
  const user = userEvent.setup()
  const form = (loading: boolean) => (
    <form onSubmit={onSubmit}>
      <Button type="submit" loading={loading} onClick={onClick}>
        Sign in
      </Button>
    </form>
  )
  const { rerender } = render(form(false))
  const button = screen.getByRole('button', { name: 'Sign in' })
  button.focus()

  rerender(form(true))
  expect(button).toHaveFocus()
  expect(button).toHaveAttribute('aria-busy', 'true')
  expect(button).toHaveAttribute('aria-disabled', 'true')
  expect(button).toHaveAccessibleName('Sign in Loading')

  await user.click(button)
  await user.keyboard('{Enter}')
  expect(onClick).not.toHaveBeenCalled()
  expect(onSubmit).not.toHaveBeenCalled()
})

test('the loading text follows the language', async () => {
  await i18n.changeLanguage('de')
  render(<Button loading>Anmelden</Button>)
  expect(screen.getByRole('button')).toHaveAccessibleName('Anmelden Wird geladen')
})

test('an icon comes with the label and adds nothing to the name', () => {
  render(<Button icon={<ApproveIcon />}>Approve</Button>)
  const button = screen.getByRole('button', { name: 'Approve' })
  expect(button.querySelector('svg')).toBeInTheDocument()
})

test('other attributes reach the button', () => {
  render(
    <Button variant="danger" aria-describedby="consequence" className="extra">
      Remove member
    </Button>,
  )
  const button = screen.getByRole('button', { name: 'Remove member' })
  expect(button).toHaveAttribute('aria-describedby', 'consequence')
  expect(button).toHaveClass('extra')
})

test('every kind of button passes the accessibility rules', async () => {
  const { container } = render(
    <>
      <Button>Primary</Button>
      <Button variant="secondary">Secondary</Button>
      <Button variant="quiet">Quiet</Button>
      <Button variant="danger">Danger</Button>
      <Button disabled>Disabled</Button>
      <Button loading>Loading</Button>
      <Button icon={<ApproveIcon />} fullWidth>
        With an icon
      </Button>
    </>,
  )
  expect(await axeViolations(container)).toEqual([])
})
