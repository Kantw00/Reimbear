import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { Checkbox } from './Checkbox.tsx'

test('a checkbox is ticked by its box, by its label and by the space bar', async () => {
  const onChange = vi.fn()
  const user = userEvent.setup()
  render(<Checkbox label="Remember this device for 30 days" name="remember" onChange={onChange} />)
  const checkbox = screen.getByRole('checkbox', { name: 'Remember this device for 30 days' })
  expect(checkbox).not.toBeChecked()

  await user.click(checkbox)
  expect(checkbox).toBeChecked()
  await user.click(screen.getByText('Remember this device for 30 days'))
  expect(checkbox).not.toBeChecked()
  expect(checkbox).toHaveFocus()
  await user.keyboard(' ')
  expect(checkbox).toBeChecked()
  expect(checkbox).toHaveAttribute('name', 'remember')
  expect(onChange).toHaveBeenCalledTimes(3)
})

test('the hint and the error describe the checkbox', () => {
  const { rerender } = render(<Checkbox label="I have saved my recovery codes" hint="You will not see them again." />)
  expect(screen.getByRole('checkbox')).toHaveAccessibleDescription('You will not see them again.')
  expect(screen.getByRole('checkbox')).toBeValid()
  expect(screen.getByRole('alert')).toBeEmptyDOMElement()

  rerender(
    <Checkbox
      label="I have saved my recovery codes"
      hint="You will not see them again."
      error="Confirm that you have saved the codes."
    />,
  )
  expect(screen.getByRole('checkbox')).toBeInvalid()
  expect(screen.getByRole('checkbox')).toHaveAccessibleDescription(
    'You will not see them again. Confirm that you have saved the codes.',
  )
  expect(screen.getByRole('alert')).toHaveTextContent('Confirm that you have saved the codes.')
})

test('a disabled checkbox cannot be changed', async () => {
  const user = userEvent.setup()
  render(<Checkbox label="Remember this device" defaultChecked disabled />)
  await user.click(screen.getByText('Remember this device'))
  expect(screen.getByRole('checkbox')).toBeDisabled()
  expect(screen.getByRole('checkbox')).toBeChecked()
})

test('the caller can hold the state', async () => {
  const onChange = vi.fn()
  const user = userEvent.setup()
  render(<Checkbox label="Remember this device" checked={false} onChange={onChange} />)
  await user.click(screen.getByRole('checkbox'))
  expect(onChange).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('checkbox')).not.toBeChecked()
})

test('a checkbox passes the accessibility rules in each state', async () => {
  const { container } = render(
    <>
      <Checkbox label="Remember this device" />
      <Checkbox label="Send me a summary every week" defaultChecked hint="On Monday morning." />
      <Checkbox label="I have saved my recovery codes" error="Confirm that you have saved the codes." />
      <Checkbox label="Unavailable" disabled />
      <Checkbox label="Unavailable and ticked" disabled defaultChecked />
    </>,
  )
  expect(await axeViolations(container)).toEqual([])
})
