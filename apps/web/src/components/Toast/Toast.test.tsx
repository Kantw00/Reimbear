import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { i18n } from '../../i18n/index.ts'
import { Dialog } from '../Dialog/Dialog.tsx'
import { ToastProvider, useToast } from './Toast.tsx'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function Page() {
  const toast = useToast()
  return (
    <main>
      <button type="button" onClick={() => toast.show({ kind: 'success', message: 'Invitation sent to Luc Morel.' })}>
        Invite
      </button>
      <button
        type="button"
        onClick={() =>
          toast.show({ kind: 'danger', title: 'Not saved', message: 'The server did not answer. Try again.' })
        }
      >
        Save
      </button>
    </main>
  )
}

function renderPage() {
  return render(
    <ToastProvider>
      <Page />
    </ToastProvider>,
  )
}

test('the region is on the page before any message, so that screen readers watch it', () => {
  renderPage()
  const region = screen.getByRole('region', { name: 'Notifications' })
  expect(within(region).getByRole('status')).toBeEmptyDOMElement()
  expect(within(region).getByRole('alert')).toBeEmptyDOMElement()
  expect(within(region).queryByRole('listitem')).not.toBeInTheDocument()
})

test('a message appears in the region and is announced without interrupting', async () => {
  const user = userEvent.setup()
  renderPage()
  await user.click(screen.getByRole('button', { name: 'Invite' }))

  const region = screen.getByRole('region', { name: 'Notifications' })
  expect(within(region).getByRole('listitem')).toHaveTextContent('Invitation sent to Luc Morel.')
  // The kind is said in a word, not by the colour alone.
  expect(within(region).getByRole('listitem')).toHaveTextContent('Success')
  expect(within(region).getByRole('status')).toHaveTextContent('SuccessInvitation sent to Luc Morel.')
  expect(within(region).getByRole('alert')).toBeEmptyDOMElement()
})

test('an error interrupts the screen reader', async () => {
  const user = userEvent.setup()
  renderPage()
  await user.click(screen.getByRole('button', { name: 'Save' }))

  const region = screen.getByRole('region', { name: 'Notifications' })
  expect(within(region).getByRole('alert')).toHaveTextContent('ErrorNot savedThe server did not answer. Try again.')
  expect(within(region).getByRole('status')).toBeEmptyDOMElement()
  expect(within(region).getByRole('listitem')).toHaveTextContent('Not saved')
})

test('an announcement is taken away once it has been read, and the message stays in sight', () => {
  vi.useFakeTimers()
  renderPage()
  act(() => screen.getByRole('button', { name: 'Save' }).click())
  const region = screen.getByRole('region', { name: 'Notifications' })
  expect(within(region).getByRole('alert')).not.toBeEmptyDOMElement()

  act(() => void vi.advanceTimersByTime(1000))
  expect(within(region).getByRole('alert')).toBeEmptyDOMElement()
  expect(within(region).getByRole('listitem')).toHaveTextContent('Not saved')
})

test('a message can be dismissed, and the newest is shown last', async () => {
  const user = userEvent.setup()
  renderPage()
  await user.click(screen.getByRole('button', { name: 'Invite' }))
  await user.click(screen.getByRole('button', { name: 'Save' }))
  const region = screen.getByRole('region', { name: 'Notifications' })
  expect(within(region).getAllByRole('listitem')).toHaveLength(2)
  expect(within(region).getAllByRole('listitem')[1]).toHaveTextContent('Not saved')

  await user.click(within(region).getAllByRole('button', { name: 'Dismiss' })[0] as HTMLElement)
  expect(within(region).getAllByRole('listitem')).toHaveLength(1)
  expect(within(region).getByRole('listitem')).toHaveTextContent('Not saved')
})

test('good news leaves by itself after six seconds, an error stays until it is dismissed', () => {
  vi.useFakeTimers()
  renderPage()
  act(() => screen.getByRole('button', { name: 'Invite' }).click())
  act(() => screen.getByRole('button', { name: 'Save' }).click())
  const region = screen.getByRole('region', { name: 'Notifications' })

  act(() => void vi.advanceTimersByTime(5900))
  expect(region).toHaveTextContent('Invitation sent')
  act(() => void vi.advanceTimersByTime(200))
  expect(region).not.toHaveTextContent('Invitation sent')
  act(() => void vi.advanceTimersByTime(60_000))
  expect(region).toHaveTextContent('Not saved')
})

test('a message waits for as long as the pointer or the focus is on it', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  renderPage()
  await user.click(screen.getByRole('button', { name: 'Invite' }))
  const region = screen.getByRole('region', { name: 'Notifications' })

  await user.hover(within(region).getByRole('listitem'))
  act(() => void vi.advanceTimersByTime(20_000))
  expect(region).toHaveTextContent('Invitation sent')

  await user.unhover(within(region).getByRole('listitem'))
  act(() => void vi.advanceTimersByTime(6100))
  expect(region).not.toHaveTextContent('Invitation sent')
})

test('the texts of the region follow the language', async () => {
  const user = userEvent.setup()
  renderPage()
  await act(() => i18n.changeLanguage('it'))
  await user.click(screen.getByRole('button', { name: 'Invite' }))
  expect(screen.getByRole('region', { name: 'Notifiche' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Chiudere' })).toBeInTheDocument()
})

/** A page whose dialog raises messages while it is open, as a form does when the server refuses it. */
function PageWithDialog() {
  const toast = useToast()
  return (
    <>
      <main>
        <a href="/members">Members</a>
      </main>
      <Dialog
        open
        onClose={() => {}}
        title="Invite a member"
        actions={
          <>
            <button type="button" onClick={() => toast.show({ kind: 'success', message: 'Invitation sent.' })}>
              Send
            </button>
            <button type="button" onClick={() => toast.show({ kind: 'danger', message: 'The server did not answer.' })}>
              Send again
            </button>
          </>
        }
      />
    </>
  )
}

function renderPageWithDialog() {
  return render(
    <ToastProvider>
      <PageWithDialog />
    </ToastProvider>,
  )
}

test('the region is a part of the page of its own, beside the app', () => {
  const { container } = renderPage()
  const region = screen.getByRole('region', { name: 'Notifications' })
  expect(region.parentElement).toBe(document.body)
  expect(container).not.toContainElement(region)
})

test('the region leaves the page with its provider', () => {
  const { unmount } = renderPage()
  unmount()
  expect(screen.queryByRole('region', { name: 'Notifications' })).not.toBeInTheDocument()
})

test('a message shown while a dialog is open is not in a part of the page that is set aside', async () => {
  const user = userEvent.setup()
  const { container } = renderPageWithDialog()
  // The dialog has set the app aside.
  expect(container).toHaveAttribute('inert')
  await user.click(screen.getByRole('button', { name: 'Send' }))

  const region = screen.getByRole('region', { name: 'Notifications' })
  expect(region.closest('[inert]')).toBeNull()
  // Nor does the dialog hide it from screen readers, as `aria-modal="true"` would hide all that is outside it.
  expect(document.querySelector('[aria-modal="true"]')).toBeNull()
  expect(within(region).getByRole('status')).toHaveTextContent('SuccessInvitation sent.')
  expect(within(region).getByRole('listitem')).toHaveTextContent('Invitation sent.')

  // Its button can be pressed while the dialog is still open.
  await user.click(within(region).getByRole('button', { name: 'Dismiss' }))
  expect(within(region).queryByRole('listitem')).not.toBeInTheDocument()
  expect(screen.getByRole('dialog')).toBeInTheDocument()
})

/** The layer of a class in a style sheet of the app, as its `z-index` says. */
function layer(file: string, name: string): number {
  const styles = readFileSync(join(import.meta.dirname, '../..', file), 'utf8')
  const [, value] = new RegExp(`\\.${name}\\s*\\{[^}]*z-index:\\s*(\\d+)`).exec(styles) ?? []
  return Number(value)
}

test('the region lies over the veil of a dialog and of the drawer', () => {
  // The test environment lays nothing out: the layers are read from the style sheets.
  const region = layer('components/Toast/Toast.module.css', 'region')
  expect(region).toBeGreaterThan(layer('components/Dialog/Dialog.module.css', 'backdrop'))
  expect(region).toBeGreaterThan(layer('layouts/AppShell/AppShell.module.css', 'backdrop'))
})

test('with a dialog open, the Tab key goes round the dialog and the messages', async () => {
  const user = userEvent.setup()
  renderPageWithDialog()
  const send = screen.getByRole('button', { name: 'Send' })
  const sendAgain = screen.getByRole('button', { name: 'Send again' })
  const close = screen.getByRole('button', { name: 'Close' })
  expect(send).toHaveFocus()
  await user.keyboard('{Enter}')
  await user.tab()
  await user.keyboard('{Enter}')
  const [first, second] = screen.getAllByRole('button', { name: 'Dismiss' }) as [HTMLElement, HTMLElement]

  await user.tab()
  expect(close).toHaveFocus()
  await user.tab()
  expect(first).toHaveFocus()
  await user.tab()
  expect(second).toHaveFocus()
  await user.tab()
  expect(send).toHaveFocus()

  await user.tab({ shift: true })
  expect(second).toHaveFocus()
  await user.tab({ shift: true })
  expect(first).toHaveFocus()
  await user.tab({ shift: true })
  expect(close).toHaveFocus()

  // Once the last message is dismissed, the Tab key stays in the dialog as before.
  await user.tab()
  await user.keyboard('{Enter}')
  await user.click(screen.getByRole('button', { name: 'Dismiss' }))
  sendAgain.focus()
  await user.tab()
  expect(close).toHaveFocus()
  await user.tab()
  expect(send).toHaveFocus()
})

test('the page keeps the height of the messages clear when it scrolls to a control, while there are some', async () => {
  // The test environment lays nothing out: the region is given a height.
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.getAttribute('aria-label') === 'Notifications' ? 96 : 0
  })
  const covered = () => document.documentElement.style.getPropertyValue('--rb-covered-bottom')
  const user = userEvent.setup()
  const { unmount } = renderPage()
  expect(covered()).toBe('')

  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(covered()).toBe('96px')
  await user.click(screen.getByRole('button', { name: 'Dismiss' }))
  expect(covered()).toBe('')

  await user.click(screen.getByRole('button', { name: 'Save' }))
  unmount()
  expect(covered()).toBe('')
})

test('a component outside the provider is told what it needs', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(() => render(<Page />)).toThrow('useToast needs a ToastProvider above it')
  error.mockRestore()
})

test('the region passes the accessibility rules, empty and with messages', async () => {
  const user = userEvent.setup()
  renderPage()
  expect(await axeViolations(document.body)).toEqual([])
  await user.click(screen.getByRole('button', { name: 'Invite' }))
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(await axeViolations(document.body)).toEqual([])
})

test('messages beside an open dialog pass the accessibility rules', async () => {
  const user = userEvent.setup()
  renderPageWithDialog()
  await user.click(screen.getByRole('button', { name: 'Send' }))
  await user.click(screen.getByRole('button', { name: 'Send again' }))
  expect(await axeViolations(document.body)).toEqual([])
})
