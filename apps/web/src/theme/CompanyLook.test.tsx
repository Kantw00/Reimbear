import { reimbearTheme } from '@reimbear/theme'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { json, mockApi } from '../../test/api-mock.ts'
import { publishedLook, TEAL, VIOLET } from '../../test/looks.ts'
import { renderApp } from '../../test/render-app.tsx'

const ACME = { id: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0a01', name: 'Acme', roles: ['employee'], ssoRequired: false }
const BRAVO = { id: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0b02', name: 'Bravo', roles: ['employee'], ssoRequired: false }
const LOGO = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0d05'
const PHOTO = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0d07'
const ICON = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0d06'

const ada = { id: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0c03', name: 'Ada Admin', email: 'ada@acme.test', locale: 'en' }
const acmeLook = publishedLook({ name: 'Acme', primary: TEAL }, { 'logo-light': LOGO, icon: ICON })
const bravoLook = publishedLook({ name: 'Bravo', primary: VIOLET })

const companyOf = (request: Request) => new URL(request.url).searchParams.get('company')
const setUp = { 'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }) }
const signedOut = { ...setUp, 'GET /api/session': () => json({ code: 'UNAUTHENTICATED' }, 401) }
const signedIn = {
  ...setUp,
  'GET /api/session': () => json({ user: ada, method: 'password+totp', next: null, ssoCompanyId: null }),
  'GET /api/companies': () => json({ companies: [ACME, BRAVO] }),
  'GET /api/companies/current': () => json({}),
}
const image = {
  [`GET /api/look/assets/${LOGO}`]: () => new Response('logo'),
  [`GET /api/look/assets/${ICON}`]: () => new Response('icon'),
}

const mainColour = () => getComputedStyle(document.documentElement).getPropertyValue('--rb-primary')
const home = (name: string) => screen.findByRole('link', { name: `${name}, home page` })

test('changing the company changes the look, back and forth', async () => {
  const user = userEvent.setup()
  const looks: Record<string, object> = { [ACME.id]: acmeLook, [BRAVO.id]: bravoLook }
  mockApi({
    ...signedIn,
    ...image,
    'GET /api/look': (_body, request) => json(looks[companyOf(request) ?? ''] ?? { version: 0 }),
  })
  renderApp('/account')
  expect((await home('Acme')).querySelector('img')).toHaveAttribute('src', expect.stringMatching(/^blob:/))
  expect(mainColour()).toBe(TEAL)

  await user.selectOptions(screen.getByRole('combobox', { name: 'Company' }), 'Bravo')
  // Bravo has no logo: its name stands in its place, and nothing of Acme stays.
  const bravo = await home('Bravo')
  expect(bravo).toHaveTextContent('Bravo')
  expect(bravo.querySelector('img')).toBeNull()
  expect(mainColour()).toBe(VIOLET)

  await user.selectOptions(screen.getByRole('combobox', { name: 'Company' }), 'Acme')
  expect((await home('Acme')).querySelector('img')).toBeInTheDocument()
  expect(mainColour()).toBe(TEAL)
})

test('a company without a look, or whose look does not come, has that of Reimbear and not the one before', async () => {
  const user = userEvent.setup()
  mockApi({
    ...signedIn,
    ...image,
    'GET /api/look': (_body, request) =>
      companyOf(request) === ACME.id ? json(acmeLook) : json({ code: 'UNKNOWN' }, 500),
  })
  renderApp('/account')
  await home('Acme')
  await user.selectOptions(screen.getByRole('combobox', { name: 'Company' }), 'Bravo')
  await home('Reimbear')
  expect(mainColour()).toBe(reimbearTheme.colors.light.primary)
})

test('a look that arrives after the person went to another company is not shown', async () => {
  const user = userEvent.setup()
  const late = Promise.withResolvers<Response>()
  mockApi({
    ...signedIn,
    ...image,
    'GET /api/look': (_body, request) => {
      if (companyOf(request) === BRAVO.id) return json(bravoLook)
      if (companyOf(request) === ACME.id) return late.promise
      return json({ version: 0 })
    },
  })
  renderApp('/account')
  await user.selectOptions(await screen.findByRole('combobox', { name: 'Company' }), 'Bravo')
  await home('Bravo')
  await act(async () => late.resolve(json(acmeLook)))
  expect(mainColour()).toBe(VIOLET)
})

test('while the look of another company is on its way, nothing of the one before is on screen', async () => {
  const user = userEvent.setup()
  const late = Promise.withResolvers<Response>()
  mockApi({
    ...signedIn,
    ...image,
    'GET /api/look': (_body, request) => {
      if (companyOf(request) === BRAVO.id) return late.promise
      return json(companyOf(request) === ACME.id ? acmeLook : { version: 0 })
    },
  })
  renderApp('/account')
  await home('Acme')
  await user.selectOptions(screen.getByRole('combobox', { name: 'Company' }), 'Bravo')
  expect(screen.getByRole('link', { name: 'Reimbear, home page' })).toBeInTheDocument()
  expect(mainColour()).toBe(reimbearTheme.colors.light.primary)

  await act(async () => late.resolve(json(bravoLook)))
  await home('Bravo')
  expect(mainColour()).toBe(VIOLET)
})

test('the logo and the colours do not wait for the image of the sign-in page', async () => {
  mockApi({
    ...signedIn,
    ...image,
    [`GET /api/look/assets/${PHOTO}`]: () => new Promise<Response>(() => {}),
    'GET /api/look': (_body, request) =>
      json(
        companyOf(request) === ACME.id
          ? publishedLook({ name: 'Acme', primary: TEAL }, { 'logo-light': LOGO, welcome: PHOTO })
          : { version: 0 },
      ),
  })
  renderApp('/account')
  expect((await home('Acme')).querySelector('img')).toBeInTheDocument()
  expect(mainColour()).toBe(TEAL)
})

test.each([
  ['after a sign-out', true],
  ['without a sign-out in between', false],
])('the next person in a tab never sees the company of the one before, %s', async (_, signsOut) => {
  const bob = { ...ada, id: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0c04', name: 'Bob', email: 'bob@bravo.test' }
  const companiesOfBob = Promise.withResolvers<Response>()
  let person: typeof ada | null = ada
  mockApi({
    ...signedIn,
    ...image,
    'GET /api/session': () =>
      person
        ? json({ user: person, method: 'password+totp', next: null, ssoCompanyId: null })
        : json({ code: 'UNAUTHENTICATED' }, 401),
    'GET /api/companies': () => (person === ada ? json({ companies: [ACME, BRAVO] }) : companiesOfBob.promise),
    'GET /api/look': (_body, request) => {
      if (companyOf(request) === ACME.id) return json(acmeLook)
      return json(companyOf(request) === BRAVO.id ? bravoLook : { version: 0 })
    },
  })
  const { location } = renderApp('/account')
  await home('Acme')

  // The app asks who is signed in each time the person comes back to the tab.
  const comeBack = () => act(async () => void window.dispatchEvent(new Event('focus')))
  if (signsOut) {
    person = null
    await comeBack()
    await waitFor(() => expect(location()).toMatch(/^\/sign-in/))
    expect(mainColour()).toBe(reimbearTheme.colors.light.primary)
  }
  person = bob
  await comeBack()
  await home('Reimbear')
  // Whatever could still come has come, but the list.
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
  expect(document.body).not.toHaveTextContent('Acme')
  expect(screen.getByRole('link', { name: 'Reimbear, home page' })).toBeInTheDocument()
  expect(mainColour()).toBe(reimbearTheme.colors.light.primary)

  await act(async () => companiesOfBob.resolve(json({ companies: [BRAVO] })))
  await home('Bravo')
  expect(mainColour()).toBe(VIOLET)
})

test('a page that is opened again does not show the company that the tab remembers before the list has it', async () => {
  sessionStorage.setItem('reimbear.company', ACME.id)
  const companies = Promise.withResolvers<Response>()
  const asked: (string | null)[] = []
  mockApi({
    ...signedIn,
    'GET /api/companies': () => companies.promise,
    'GET /api/look': (_body, request) => {
      asked.push(companyOf(request))
      return json(companyOf(request) === BRAVO.id ? bravoLook : { version: 0 })
    },
  })
  renderApp('/account')
  await home('Reimbear')
  await act(async () => companies.resolve(json({ companies: [BRAVO] })))
  await home('Bravo')
  expect(asked).toEqual([null, BRAVO.id])
})

test('before sign-in, the only company of an installation shows its look', async () => {
  const asked = vi.fn()
  mockApi({
    ...signedOut,
    ...image,
    'GET /api/look': (_body, request) => {
      asked(companyOf(request))
      return json(acmeLook)
    },
  })
  renderApp('/sign-in')
  expect(await screen.findByRole('img', { name: 'Acme' })).toBeInTheDocument()
  expect(mainColour()).toBe(TEAL)
  expect(asked.mock.calls).toEqual([[null]])
})

test('the link of an invitation names the company whose look is shown', async () => {
  mockApi({
    ...signedOut,
    'GET /api/look': (_body, request) => json(companyOf(request) === BRAVO.id ? bravoLook : { version: 0 }),
    'POST /api/invitations/inspect': () =>
      json({ companyName: 'Bravo', email: 'ada@bravo.test', accountExists: false }),
  })
  const { router } = renderApp(`/invitation#company=${BRAVO.id}&token=the-token`)
  await waitFor(() => expect(mainColour()).toBe(VIOLET))
  // The page takes the token out of the address, and is still that of Bravo.
  await act(() => router.navigate('/invitation', { replace: true }))
  expect(mainColour()).toBe(VIOLET)
  await act(() => router.navigate('/sign-in'))
  await waitFor(() => expect(mainColour()).toBe(reimbearTheme.colors.light.primary))
})

test('an image that does not come leaves the rest of the look in place', async () => {
  mockApi({
    ...signedOut,
    [`GET /api/look/assets/${LOGO}`]: () => json({ code: 'NOT_FOUND' }, 404),
    [`GET /api/look/assets/${ICON}`]: () => new Response('icon'),
    'GET /api/look': () => json(acmeLook),
  })
  renderApp('/sign-in')
  await waitFor(() => expect(mainColour()).toBe(TEAL))
  expect(screen.queryByRole('img', { name: 'Reimbear' })).not.toBeInTheDocument()
  expect(screen.getByRole('banner')).toHaveTextContent('Acme')
})
