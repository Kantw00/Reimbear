import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { SecurityIcon } from '../../icons/index.ts'
import { Menu } from './Menu.tsx'

function setup() {
  const onSelect = { profile: vi.fn(), security: vi.fn(), signOut: vi.fn() }
  const user = userEvent.setup()
  render(
    <>
      <Menu
        button="Mia Keller"
        items={[
          { id: 'profile', label: 'Profile', onSelect: onSelect.profile },
          { id: 'security', label: 'Security', icon: <SecurityIcon />, onSelect: onSelect.security },
          { id: 'sign-out', label: 'Sign out', onSelect: onSelect.signOut },
        ]}
      />
      <button type="button">Elsewhere</button>
    </>,
  )
  return { user, onSelect, button: screen.getByRole('button', { name: 'Mia Keller' }) }
}

test('the menu is closed until its button is pressed', async () => {
  const { user, button } = setup()
  expect(button).toHaveAttribute('aria-haspopup', 'menu')
  expect(button).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()

  await user.click(button)
  expect(button).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByRole('menu', { name: 'Mia Keller' })).toBeInTheDocument()
  expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Profile', 'Security', 'Sign out'])
  expect(screen.getByRole('menuitem', { name: 'Profile' })).toHaveFocus()
})

test('the arrow keys move through the items and go round', async () => {
  const { user, button } = setup()
  button.focus()
  await user.keyboard('{ArrowDown}')
  expect(screen.getByRole('menuitem', { name: 'Profile' })).toHaveFocus()
  await user.keyboard('{ArrowDown}{ArrowDown}')
  expect(screen.getByRole('menuitem', { name: 'Sign out' })).toHaveFocus()
  await user.keyboard('{ArrowDown}')
  expect(screen.getByRole('menuitem', { name: 'Profile' })).toHaveFocus()
  await user.keyboard('{ArrowUp}')
  expect(screen.getByRole('menuitem', { name: 'Sign out' })).toHaveFocus()
  await user.keyboard('{Home}')
  expect(screen.getByRole('menuitem', { name: 'Profile' })).toHaveFocus()
  await user.keyboard('{End}')
  expect(screen.getByRole('menuitem', { name: 'Sign out' })).toHaveFocus()
})

test('the up arrow on the button opens the menu at its last item', async () => {
  const { user, button } = setup()
  button.focus()
  await user.keyboard('{ArrowUp}')
  expect(screen.getByRole('menuitem', { name: 'Sign out' })).toHaveFocus()
})

test('a letter goes to the next item that starts with it', async () => {
  const { user, button } = setup()
  await user.click(button)
  await user.keyboard('s')
  expect(screen.getByRole('menuitem', { name: 'Security' })).toHaveFocus()
  await user.keyboard('s')
  expect(screen.getByRole('menuitem', { name: 'Sign out' })).toHaveFocus()
})

test('choosing an item does what it says, closes the menu and returns the focus', async () => {
  const { user, onSelect, button } = setup()
  await user.click(button)
  await user.keyboard('{ArrowDown}{Enter}')
  expect(onSelect.security).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  expect(button).toHaveFocus()

  await user.click(button)
  await user.click(screen.getByRole('menuitem', { name: 'Sign out' }))
  expect(onSelect.signOut).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
})

test('Escape closes the menu and returns the focus to its button', async () => {
  const { user, onSelect, button } = setup()
  await user.click(button)
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  expect(button).toHaveFocus()
  expect(onSelect.profile).not.toHaveBeenCalled()
})

test('a press elsewhere or the Tab key closes the menu', async () => {
  const { user, button } = setup()
  await user.click(button)
  await user.click(screen.getByRole('button', { name: 'Elsewhere' }))
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()

  await user.click(button)
  await user.tab()
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
})

test('a second press on the button closes the menu', async () => {
  const { user, button } = setup()
  await user.click(button)
  await user.click(button)
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  expect(button).toHaveAttribute('aria-expanded', 'false')
})

test('a button that shows no word takes its name from the label', () => {
  render(<Menu label="Account of Mia Keller" button={<SecurityIcon />} items={[]} />)
  expect(screen.getByRole('button', { name: 'Account of Mia Keller' })).toBeInTheDocument()
})

test('a menu passes the accessibility rules, closed and open', async () => {
  const { user, button } = setup()
  expect(await axeViolations(document.body)).toEqual([])
  await user.click(button)
  expect(await axeViolations(document.body)).toEqual([])
})
