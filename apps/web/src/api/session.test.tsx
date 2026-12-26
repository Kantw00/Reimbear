import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, useState } from 'react'
import { expect, test, vi } from 'vitest'
import { json, mockApi } from '../../test/api-mock.ts'
import { ToastProvider } from '../components/index.ts'
import { chooseLanguage, i18n } from '../i18n/index.ts'
import { api, setCompanyId } from './client.ts'
import { CompanyProvider, useCompany } from './company.tsx'
import { SessionProvider, useSession } from './session.tsx'

const ada = { id: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0c03', name: 'Ada Admin', email: 'ada@acme.test', locale: 'en' }
const bob = {
  ...ada,
  id: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0c04',
  name: 'Bob Beta',
  email: 'bob@bravo.test',
  locale: 'fr',
}
const unauthenticated = () => json({ code: 'UNAUTHENTICATED' }, 401)
const session = (user = ada, next: string | null = null) =>
  json({ user, method: 'password+totp', next, ssoCompanyId: null })
const company = (id: string, name: string) => ({ id, name, roles: ['admin'], ssoRequired: false })

const comeBack = () => act(() => void window.dispatchEvent(new Event('focus')))

function Probe({ onOpen }: { onOpen?: (() => void) | undefined }) {
  const { status, user, refresh } = useSession()
  const { current } = useCompany()
  useEffect(() => onOpen?.(), [onOpen])
  return (
    <button type="button" onClick={() => void refresh()}>
      {[status, user?.locale, current?.name].filter(Boolean).join(' ')}
    </button>
  )
}

/** A page that asks again each time its company changes. */
function AskingPage() {
  const { current } = useCompany()
  useEffect(() => {
    if (current) void api.GET('/api/members')
  }, [current])
  return current?.name
}

/** A page that says whose it is, and sends what is typed in it. */
function Writer() {
  const { user: reader } = useSession()
  const [typed, setTyped] = useState('')
  return (
    <>
      <p>{reader?.name}</p>
      <input value={typed} onChange={(event) => setTyped(event.target.value)} />
      <button type="button" onClick={() => void api.PATCH('/api/companies/current', { body: { name: typed } })}>
        Save
      </button>
    </>
  )
}

function renderProbe(onOpen?: () => void) {
  return render(
    <ToastProvider>
      <SessionProvider>
        <CompanyProvider>
          <Probe onOpen={onOpen} />
        </CompanyProvider>
      </SessionProvider>
    </ToastProvider>,
  )
}

test('a language chosen before sign-in is saved once the session owes nothing more, and not before', async () => {
  const user = userEvent.setup()
  let answer = unauthenticated
  const { calls } = mockApi({
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () => answer(),
    'GET /api/companies': () => json({ companies: [] }),
    'PATCH /api/account': () => json({ user: { ...ada, locale: 'it' } }),
  })
  const saves = () => calls.filter((call) => call.key === 'PATCH /api/account')
  renderProbe()
  const probe = await screen.findByRole('button', { name: 'signed-out' })
  await act(() => chooseLanguage('it'))

  answer = () => session(ada, 'second-factor')
  await user.click(probe)
  await waitFor(() => expect(probe).toHaveTextContent('pending en'))
  expect(saves()).toEqual([])

  answer = () => session()
  await user.click(probe)
  await waitFor(() => expect(probe).toHaveTextContent('signed-in it'))
  expect(saves()).toHaveLength(1)
  expect(i18n.language).toBe('it')
})

test('of two choices in a row, the last one is what the account keeps', async () => {
  const saved: unknown[] = []
  mockApi({
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () => session(),
    'GET /api/companies': () => json({ companies: [] }),
    'PATCH /api/account': async (body) => {
      // The first request is the slow one.
      if (saved.length === 0) await new Promise((resolve) => setTimeout(resolve, 30))
      saved.push(body)
      return json({ user: ada })
    },
  })
  renderProbe()
  const probe = await screen.findByRole('button', { name: 'signed-in en' })
  await act(async () => {
    await chooseLanguage('it')
    await new Promise((resolve) => setTimeout(resolve, 5))
    await chooseLanguage('fr')
  })
  await waitFor(() => expect(probe).toHaveTextContent('signed-in fr'))
  expect(saved).toEqual([{ locale: 'it' }, { locale: 'fr' }])
  expect(i18n.language).toBe('fr')
})

test('asking for the session again brings the companies up to date', async () => {
  const user = userEvent.setup()
  let companies = [company('acme', 'Acme')]
  mockApi({
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () => session(),
    'GET /api/companies': () => json({ companies }),
  })
  renderProbe()
  const probe = await screen.findByRole('button', { name: 'signed-in en Acme' })

  // As when an invitation to a second company is accepted, which then becomes the one of the tab.
  companies = [...companies, company('bravo', 'Bravo')]
  setCompanyId('bravo')
  await user.click(probe)
  await waitFor(() => expect(probe).toHaveTextContent('signed-in en Bravo'))
})

test('the pages of one person are not kept for the next, nor is a language that was not saved', async () => {
  let answer = () => session()
  const { calls } = mockApi({
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () => answer(),
    'GET /api/companies': () => json({ companies: [company('acme', 'Acme')] }),
    'PATCH /api/account': () => json({ code: 'RATE_LIMITED' }, 429),
  })
  const onOpen = vi.fn()
  renderProbe(onOpen)
  await screen.findByRole('button', { name: 'signed-in en Acme' })
  await act(() => chooseLanguage('it'))
  await waitFor(() => expect(calls.at(-1)?.key).toBe('PATCH /api/account'))
  expect(onOpen).toHaveBeenCalledTimes(1)

  answer = () => session(bob)
  comeBack()
  expect(await screen.findByRole('button', { name: 'signed-in fr Acme' })).toBeInTheDocument()
  expect(onOpen).toHaveBeenCalledTimes(2)
  await waitFor(() => expect(i18n.language).toBe('fr'))
  expect(calls.filter((call) => call.key === 'PATCH /api/account')).toHaveLength(1)
})

test('coming back to a tab changes nothing for the same session, nor without an answer', async () => {
  let answer = () => session()
  const { calls } = mockApi({
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () => answer(),
    'GET /api/companies': () => json({ companies: [company('acme', 'Acme')] }),
  })
  const asked = (key: string) => calls.filter((call) => call.key === key).length
  const onOpen = vi.fn()
  renderProbe(onOpen)
  await screen.findByRole('button', { name: 'signed-in en Acme' })

  comeBack()
  // The browser tells twice that a tab is back.
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  await waitFor(() => expect(asked('GET /api/session')).toBe(2))
  await act(async () => {})
  answer = () => new Response('', { status: 502 })
  comeBack()
  await waitFor(() => expect(asked('GET /api/session')).toBe(3))
  await act(async () => {})
  expect(screen.getByRole('button', { name: 'signed-in en Acme' })).toBeInTheDocument()
  expect(asked('GET /api/companies')).toBe(1)
  expect(onOpen).toHaveBeenCalledTimes(1)
})

test('the other tabs follow a sign-out and the next sign-in at once', async () => {
  const user = userEvent.setup()
  let answer = () => session()
  const { calls } = mockApi({
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () => answer(),
    'GET /api/companies': () => json({ companies: [company('acme', 'Acme')] }),
  })
  const first = within(renderProbe().container)
  const second = within(renderProbe().container)
  await first.findByRole('button', { name: 'signed-in en Acme' })
  await second.findByRole('button', { name: 'signed-in en Acme' })

  answer = unauthenticated
  await user.click(second.getByRole('button'))
  expect(await first.findByRole('button', { name: 'signed-out' })).toBeInTheDocument()

  answer = () => session(bob)
  await user.click(second.getByRole('button'))
  expect(await first.findByRole('button', { name: 'signed-in fr Acme' })).toBeInTheDocument()

  // They agree now, and stop asking.
  const settled = calls.length
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)))
  expect(calls).toHaveLength(settled)
})

test('a page that is still that of the person before is refused, and makes place for that of the next one', async () => {
  const user = userEvent.setup()
  let holder = ada
  const written: unknown[] = []
  mockApi({
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () => session(holder),
    'GET /api/companies': () => json({ companies: [company('acme', 'Acme')] }),
    // As the server does.
    'PATCH /api/companies/current': (body, request) => {
      if (request.headers.get('X-User-Id') !== holder.id) return json({ code: 'SESSION_CHANGED' }, 401)
      written.push([holder.name, body])
      return json({})
    },
  })
  render(
    <ToastProvider>
      <SessionProvider>
        <Writer />
      </SessionProvider>
    </ToastProvider>,
  )
  await screen.findByText('Ada Admin')
  await user.type(screen.getByRole('textbox'), 'Secret of Ada')

  // Bob signs in with another tab, and nothing has told this one.
  holder = bob
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByText('Bob Beta')).toBeInTheDocument()
  expect(screen.getByRole('textbox')).toHaveValue('')
  expect(written).toEqual([])

  await user.type(screen.getByRole('textbox'), 'Of Bob')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(written).toEqual([['Bob Beta', { name: 'Of Bob' }]]))
})

test('a refusal that changes no company tells the pages nothing new', async () => {
  const { calls } = mockApi({
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () => session(),
    'GET /api/companies': () => json({ companies: [company('acme', 'Acme')] }),
    'GET /api/members': () => json({ code: 'NOT_FOUND' }, 404),
  })
  render(
    <ToastProvider>
      <SessionProvider>
        <CompanyProvider>
          <AskingPage />
        </CompanyProvider>
      </SessionProvider>
    </ToastProvider>,
  )
  await screen.findByText('Acme')
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)))
  expect(calls.filter((call) => call.key === 'GET /api/members')).toHaveLength(1)
  expect(calls.filter((call) => call.key === 'GET /api/companies')).toHaveLength(2)
})
