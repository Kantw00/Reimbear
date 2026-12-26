import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { Select } from './Select.tsx'

function roles(props: Partial<React.ComponentProps<typeof Select>> = {}) {
  return (
    <Select label="Role" {...props}>
      <option value="employee">Employee</option>
      <option value="manager">Manager</option>
      <option value="accountant">Accountant</option>
    </Select>
  )
}

test('a select offers its options under its label', async () => {
  const onChange = vi.fn()
  const user = userEvent.setup()
  render(roles({ name: 'role', defaultValue: 'employee', onChange }))

  const select = screen.getByRole('combobox', { name: 'Role' })
  expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
    'Employee',
    'Manager',
    'Accountant',
  ])
  await user.selectOptions(select, 'Manager')
  expect(select).toHaveValue('manager')
  expect(select).toHaveAttribute('name', 'role')
  expect(onChange).toHaveBeenCalledTimes(1)
})

test('the hint and the error describe the select', () => {
  render(roles({ hint: 'A person can have several roles.', error: 'Choose a role.' }))
  expect(screen.getByRole('combobox')).toBeInvalid()
  expect(screen.getByRole('combobox')).toHaveAccessibleDescription('A person can have several roles. Choose a role.')
  expect(screen.getByRole('alert')).toHaveTextContent('Choose a role.')
})

test('a disabled select cannot be changed', async () => {
  const user = userEvent.setup()
  render(roles({ disabled: true, defaultValue: 'employee' }))
  await user.selectOptions(screen.getByRole('combobox'), 'Manager').catch(() => undefined)
  expect(screen.getByRole('combobox')).toBeDisabled()
  expect(screen.getByRole('combobox')).toHaveValue('employee')
})

test('a select passes the accessibility rules in each state', async () => {
  const { container } = render(
    <>
      {roles()}
      {roles({ label: 'Second role', hint: 'A person can have several roles.', optional: true })}
      {roles({ label: 'Role of the guest', error: 'Choose a role.' })}
      {roles({ label: 'Former role', disabled: true })}
      {roles({ label: 'Filter by role', hideLabel: true })}
    </>,
  )
  expect(await axeViolations(container)).toEqual([])
})
