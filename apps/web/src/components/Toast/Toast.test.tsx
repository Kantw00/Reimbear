import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import { axeViolations } from '../../../test/axe.ts'
import { i18n } from '../../i18n/index.ts'
import { ToastProvider, useToast } from './Toast.tsx'

afterEach(() => vi.useRealTimers())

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

test('a component outside the provider is told what it needs', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(() => render(<Page />)).toThrow('useToast needs a ToastProvider above it')
  error.mockRestore()
})

test('the region passes the accessibility rules, empty and with messages', async () => {
  const user = userEvent.setup()
  const { container } = renderPage()
  expect(await axeViolations(container)).toEqual([])
  await user.click(screen.getByRole('button', { name: 'Invite' }))
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(await axeViolations(container)).toEqual([])
})
