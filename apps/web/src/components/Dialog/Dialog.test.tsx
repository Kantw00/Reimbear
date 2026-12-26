import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, test, vi } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { i18n } from '../../i18n/index.ts'
import { Button } from '../Button/Button.tsx'
import { Dialog } from './Dialog.tsx'

function RemoveMember({ onRemove = () => {} }: { onRemove?: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <main>
        <Button variant="danger" onClick={() => setOpen(true)}>
          Remove member
        </Button>
        <a href="/members">Members</a>
      </main>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Remove Luc Morel?"
        description="Luc will no longer be able to sign in."
        actions={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={onRemove}>
              Remove
            </Button>
          </>
        }
      />
    </>
  )
}

test('a closed dialog is not on the page', () => {
  render(<RemoveMember />)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('the dialog keeps and returns focus', async () => {
  const user = userEvent.setup()
  render(<RemoveMember />)
  const opener = screen.getByRole('button', { name: 'Remove member' })
  await user.click(opener)

  const dialog = screen.getByRole('dialog', { name: 'Remove Luc Morel?' })
  const cancel = screen.getByRole('button', { name: 'Cancel' })
  const close = screen.getByRole('button', { name: 'Close' })
  // The focus goes to the first control, which is the action that changes nothing.
  expect(cancel).toHaveFocus()

  await user.tab()
  expect(screen.getByRole('button', { name: 'Remove' })).toHaveFocus()
  await user.tab()
  expect(close).toHaveFocus()
  await user.tab()
  expect(cancel).toHaveFocus()
  await user.tab({ shift: true })
  expect(close).toHaveFocus()
  expect(dialog).toContainElement(document.activeElement as HTMLElement)

  await user.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(opener).toHaveFocus()
})

test('the dialog is named by its title and described by its sentence', async () => {
  const user = userEvent.setup()
  render(<RemoveMember />)
  await user.click(screen.getByRole('button', { name: 'Remove member' }))

  const dialog = screen.getByRole('dialog')
  expect(dialog).toHaveAccessibleName('Remove Luc Morel?')
  expect(dialog).toHaveAccessibleDescription('Luc will no longer be able to sign in.')
  expect(screen.getByRole('heading', { level: 2, name: 'Remove Luc Morel?' })).toBeInTheDocument()
})

test('the rest of the page cannot be reached while the dialog is open', async () => {
  const user = userEvent.setup()
  const { container } = render(<RemoveMember />)
  expect(container).not.toHaveAttribute('inert')

  await user.click(screen.getByRole('button', { name: 'Remove member' }))
  expect(container).toHaveAttribute('inert')
  expect(container).not.toContainElement(screen.getByRole('dialog'))

  await user.click(screen.getByRole('button', { name: 'Close' }))
  expect(container).not.toHaveAttribute('inert')
})

test('the dialog leaves it to `inert` to set the rest of the page aside', async () => {
  const user = userEvent.setup()
  const { container } = render(<RemoveMember />)
  await user.click(screen.getByRole('button', { name: 'Remove member' }))
  expect(container).toHaveAttribute('inert')
  // With `aria-modal="true"` a browser hides from screen readers all that is outside the dialog, and the message
  // region with it: a message raised by the dialog would be neither announced nor found.
  expect(screen.getByRole('dialog')).not.toHaveAttribute('aria-modal')
})

test('the close button and the actions work', async () => {
  const onRemove = vi.fn()
  const user = userEvent.setup()
  render(<RemoveMember onRemove={onRemove} />)

  await user.click(screen.getByRole('button', { name: 'Remove member' }))
  await user.click(screen.getByRole('button', { name: 'Remove' }))
  expect(onRemove).toHaveBeenCalledTimes(1)
  await user.click(screen.getByRole('button', { name: 'Close' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('a press beside the dialog does not close it', async () => {
  const user = userEvent.setup()
  render(<RemoveMember />)
  await user.click(screen.getByRole('button', { name: 'Remove member' }))
  await user.click(screen.getByRole('dialog').parentElement as HTMLElement)
  expect(screen.getByRole('dialog')).toBeInTheDocument()
})

test('a dialog takes the focus to its first field', async () => {
  const user = userEvent.setup()
  render(
    <Dialog open onClose={() => {}} title="Invite a member">
      <label>
        Email address
        <input type="email" />
      </label>
    </Dialog>,
  )
  expect(screen.getByRole('textbox', { name: 'Email address' })).toHaveFocus()
  await user.tab()
  expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus()
})

/** A control that goes away, or is disabled, once it was used. */
function OneTimeCheck({ then: how }: { then: string }) {
  const [done, setDone] = useState(false)
  return (
    <>
      {!(done && how === 'removed') && (
        <button type="button" disabled={done} onClick={() => setDone(true)}>
          Check the address
        </button>
      )}
      <input aria-label="Name" />
    </>
  )
}

test.each(['removed', 'disabled'])('when the control that had the focus is %s, the dialog takes it', async (how) => {
  const onClose = vi.fn()
  const user = userEvent.setup()
  render(
    <Dialog open onClose={onClose} title="Invite a member">
      <OneTimeCheck then={how} />
    </Dialog>,
  )
  await user.click(screen.getByRole('button', { name: 'Check the address' }))
  await waitFor(() => expect(screen.getByRole('dialog')).toHaveFocus())
  await user.keyboard('{Escape}')
  expect(onClose).toHaveBeenCalledTimes(1)
  // The Tab key goes on from the start of the dialog.
  await user.tab()
  expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus()
})

test('a change in the dialog leaves the focus where the person has it', async () => {
  const user = userEvent.setup()
  const dialog = (more: boolean) => (
    <Dialog open onClose={() => {}} title="Invite a member">
      <input aria-label="Name" />
      {more && <p>One more line</p>}
    </Dialog>
  )
  const { rerender } = render(dialog(false))
  await user.click(screen.getByRole('textbox', { name: 'Name' }))
  rerender(dialog(true))
  await act(async () => {})
  expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus()
})

test('a dialog that is removed while open gives the page back', () => {
  const { container, unmount, rerender } = render(<Dialog open onClose={() => {}} title="Invite a member" />)
  expect(container).toHaveAttribute('inert')
  rerender(<Dialog open={false} onClose={() => {}} title="Invite a member" />)
  expect(container).not.toHaveAttribute('inert')
  unmount()
})

test('the close button follows the language', async () => {
  await i18n.changeLanguage('fr')
  render(<Dialog open onClose={() => {}} title="Inviter un membre" />)
  expect(screen.getByRole('button', { name: 'Fermer' })).toBeInTheDocument()
})

test('an open dialog passes the accessibility rules', async () => {
  const user = userEvent.setup()
  render(<RemoveMember />)
  await user.click(screen.getByRole('button', { name: 'Remove member' }))
  expect(await axeViolations(document.body)).toEqual([])
})

test('a dialog whose action is under way cannot be closed', async () => {
  const user = userEvent.setup()
  const onClose = vi.fn()
  const dialog = (busy: boolean) => (
    <Dialog open busy={busy} onClose={onClose} title="Remove Luc Morel?" actions={<Button>Remove</Button>} />
  )
  const { rerender } = render(dialog(true))
  const close = screen.getByRole('button', { name: 'Close' })
  expect(close).toBeDisabled()
  await user.click(close)
  await user.keyboard('{Escape}')
  expect(onClose).not.toHaveBeenCalled()
  rerender(dialog(false))
  await user.keyboard('{Escape}')
  expect(onClose).toHaveBeenCalledOnce()
})
