import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, test, vi } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { Switch } from './Switch.tsx'

const LABEL = 'Require a second factor for everyone'

test('a switch is turned on and off by a press, by its label and by the space bar', async () => {
  const onChange = vi.fn()
  const user = userEvent.setup()
  render(<Switch label={LABEL} name="second-factor" onChange={onChange} />)
  const control = screen.getByRole('switch', { name: LABEL })
  expect(control).not.toBeChecked()

  await user.click(control)
  expect(control).toBeChecked()
  await user.click(screen.getByText(LABEL))
  expect(control).not.toBeChecked()
  expect(control).toHaveFocus()
  await user.keyboard(' ')
  expect(control).toBeChecked()
  expect(control).toHaveAttribute('name', 'second-factor')
  expect(onChange).toHaveBeenCalledTimes(3)
})

test('a hint describes the switch', () => {
  render(<Switch label={LABEL} hint="People without one are asked to set it up at their next sign-in." />)
  expect(screen.getByRole('switch')).toHaveAccessibleDescription(
    'People without one are asked to set it up at their next sign-in.',
  )
})

test('a disabled switch cannot be changed', async () => {
  const user = userEvent.setup()
  render(<Switch label={LABEL} defaultChecked disabled />)
  await user.click(screen.getByText(LABEL))
  expect(screen.getByRole('switch')).toBeDisabled()
  expect(screen.getByRole('switch')).toBeChecked()
})

function HeldSwitch() {
  const [on, setOn] = useState(false)
  return <Switch label={LABEL} checked={on} onChange={(event) => setOn(event.target.checked)} />
}

test('the caller can hold the state', async () => {
  const user = userEvent.setup()
  render(<HeldSwitch />)
  await user.click(screen.getByRole('switch'))
  expect(screen.getByRole('switch')).toBeChecked()
})

test('a switch passes the accessibility rules in each state', async () => {
  const { container } = render(
    <>
      <Switch label="Off" />
      <Switch label="On" defaultChecked hint="Applies from the next sign-in." />
      <Switch label="Off and disabled" disabled />
      <Switch label="On and disabled" disabled defaultChecked />
    </>,
  )
  expect(await axeViolations(container)).toEqual([])
})
