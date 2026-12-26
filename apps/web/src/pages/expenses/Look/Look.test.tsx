import type { Look } from '@reimbear/theme'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { json, mockApi } from '../../../../test/api-mock.ts'
import { axeViolations } from '../../../../test/axe.ts'
import { NO_IMAGE, ORANGE, publishedLook, TEAL, VIOLET } from '../../../../test/looks.ts'
import { renderApp } from '../../../../test/render-app.tsx'
import { i18n } from '../../../i18n/index.ts'

const COMPANY = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0a01'
const OTHER = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0b02'
const LOGO = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0d05'
const SENT = '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0d06'
const ada = { id: '6f1a4b52-0c1e-4d3a-9a55-3f0f5f6f0c03', name: 'Ada', email: 'ada@acme.test', locale: 'en' }

const REIMBEAR = {
  ...{ name: null, primary: null, accent: null, welcome: null, footer: null, showBear: true },
  assets: NO_IMAGE,
}
const ACME = {
  ...{ name: 'Acme', primary: TEAL, accent: ORANGE, welcome: null, footer: 'Acme, Example Street 1' },
  ...{ showBear: true, assets: { ...NO_IMAGE, 'logo-light': LOGO } },
}

type Answers = Parameters<typeof mockApi>[0]

/** Opens the page as an administrator of a company whose draft this is. */
async function open(draft: Look & { assets: object }, answers: Answers = {}) {
  const { calls } = mockApi({
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () => json({ user: ada, method: 'password+totp', next: null, ssoCompanyId: null }),
    'GET /api/companies': () =>
      json({ companies: [{ id: COMPANY, name: 'Acme', roles: ['admin'], ssoRequired: false }] }),
    'GET /api/companies/current': () => json({}),
    'GET /api/look/draft': () => json({ draft, adjusted: [] }),
    'PUT /api/look/draft': (body) => json({ draft: body, adjusted: [] }),
    'POST /api/look/publish': () => json({ version: 2 }),
    [`GET /api/look/assets/${LOGO}`]: () => new Response('logo'),
    ...answers,
  })
  const app = renderApp('/settings/look')
  await screen.findByRole('textbox', { name: 'Name shown' })
  const sent = (key: string) => calls.filter((call) => call.key === key).map((call) => call.body)
  return { ...app, calls, sent, user: userEvent.setup({ applyAccept: false }) }
}

/** Each field has a place for its error, which is empty while there is none. */
const alerts = () => screen.queryAllByRole('alert').filter(({ textContent }) => textContent !== '')
/** A message is on the page twice while screen readers pick it up. */
const findMessage = async (text: string) => (await screen.findAllByText(text))[0]
const preview = () => screen.getByRole('region', { name: 'Preview' })
const publish = () => screen.getByRole('button', { name: 'Publish' })
const groupOf = (name: string) => screen.getByRole('group', { name })
const fileOf = (name: string) => groupOf(name).querySelector('input[type="file"]') as HTMLInputElement
const png = (size = 1) => new File([new Uint8Array(size)], 'logo.png', { type: 'image/png' })

test('the look is shown as it was prepared, and a colour that is hard to read is named with what replaces it', async () => {
  await open(ACME)
  expect(screen.getByRole('textbox', { name: 'Name shown' })).toHaveValue('Acme')
  expect(screen.getByLabelText(/^Main colour/)).toHaveValue(TEAL)
  expect(screen.getByRole('switch', { name: 'Show the bear' })).toBeChecked()
  expect(preview()).toHaveTextContent('Welcome to Acme')

  // Only the orange is too light on white. The teal is too dark on a dark screen.
  expect(alerts()).toHaveLength(1)
  expect(alerts()[0]).toHaveTextContent(/too light to read on white\. Pages use a darker shade, #[0-9A-F]{6}\./)
  expect(screen.getByText(/On dark screens, pages use another shade, #[0-9A-F]{6}\./)).toBeInTheDocument()
})

test.each([
  ['en', 'Your people see this look on the sign-in page and in the app.'],
  ['fr', 'Vos collaborateurs voient cette apparence sur la page de connexion et dans l’application.'],
  ['de', 'Ihre Mitarbeitenden sehen dieses Erscheinungsbild auf der Anmeldeseite und in der App.'],
  ['it', 'Le persone della Sua azienda vedono questo aspetto nella pagina di accesso e nell’app.'],
])('the page promises the look only where it is shown (%s)', async (language, intro) => {
  await open(ACME)
  await act(() => i18n.changeLanguage(language))
  const page = screen.getByRole('main')
  expect(page).toHaveTextContent(intro)
  expect(page).not.toHaveTextContent(/e-?mail|pdf/i)
})

test('the end of the emails is not asked for, and stays as it was stored', async () => {
  const { user, sent } = await open(ACME)
  expect(screen.queryByDisplayValue(ACME.footer)).not.toBeInTheDocument()
  await user.click(publish())
  await waitFor(() => expect(sent('PUT /api/look/draft')).toEqual([ACME]))
})

test('the preview follows what is typed and chosen, in light and in dark, before anything is sent', async () => {
  const { user, sent } = await open(ACME)
  const name = screen.getByRole('textbox', { name: 'Name shown' })
  await user.clear(name)
  await user.type(name, 'Acme Lyon')
  expect(preview()).toHaveTextContent('Welcome to Acme Lyon')

  const scene = preview().querySelector('[inert]') as HTMLElement
  const colour = () => scene.style.getPropertyValue('--rb-primary')
  expect(colour()).toBe(TEAL)
  await user.click(within(preview()).getByRole('button', { name: 'Dark' }))
  expect(colour()).not.toBe(TEAL)
  expect(within(preview()).getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true')
  expect(sent('PUT /api/look/draft')).toEqual([])
})

test('publishing sends the whole look, says so only once it is done, and shows it on the page at once', async () => {
  const answer = Promise.withResolvers<Response>()
  let isPublished = false
  const { user, sent } = await open(ACME, {
    'POST /api/look/publish': () => answer.promise,
    'GET /api/look': () => json(isPublished ? publishedLook({ name: 'Acme Lyon', showBear: false }) : { version: 0 }),
  })
  const name = screen.getByRole('textbox', { name: 'Name shown' })
  await user.clear(name)
  await user.type(name, 'Acme Lyon')
  await user.click(screen.getByRole('switch', { name: 'Show the bear' }))
  await user.type(screen.getByRole('textbox', { name: /^Welcome text/ }), 'Good to see you.')
  await user.click(publish())

  await waitFor(() => expect(sent('POST /api/look/publish')).toHaveLength(1))
  expect(sent('PUT /api/look/draft')).toEqual([
    { ...ACME, name: 'Acme Lyon', showBear: false, welcome: 'Good to see you.' },
  ])
  expect(screen.queryByText('Look published')).not.toBeInTheDocument()

  isPublished = true
  await act(async () => answer.resolve(json({ version: 2 })))
  expect(await findMessage('Look published')).toBeInTheDocument()
  expect(await findMessage('Everyone at Acme Lyon sees it now.')).toBeInTheDocument()
  expect(await screen.findByRole('link', { name: 'Acme Lyon, home page' })).toBeInTheDocument()
})

/** The answers for an administrator of two companies, each with its own look. */
const twoCompanies: Answers = {
  'GET /api/companies': () =>
    json({
      companies: [
        { id: COMPANY, name: 'Acme', roles: ['admin'], ssoRequired: false },
        { id: OTHER, name: 'Bravo', roles: ['admin'], ssoRequired: false },
      ],
    }),
  'GET /api/look': (_body, request) => {
    const company = new URL(request.url).searchParams.get('company')
    if (company === COMPANY) return json(publishedLook({ name: 'Acme', primary: TEAL }))
    return json(company === OTHER ? publishedLook({ name: 'Bravo', primary: VIOLET }) : { version: 0 })
  },
}
const goToBravo = (user: ReturnType<typeof userEvent.setup>) =>
  user.selectOptions(screen.getByRole('combobox', { name: 'Company' }), 'Bravo')
const pageColour = () => getComputedStyle(document.documentElement).getPropertyValue('--rb-primary')

test('going to another company while the draft is saved publishes the look of the first one, and only that', async () => {
  const answer = Promise.withResolvers<Response>()
  const { user, sent, calls } = await open(ACME, { ...twoCompanies, 'PUT /api/look/draft': () => answer.promise })
  await user.click(publish())
  await waitFor(() => expect(sent('PUT /api/look/draft')).toHaveLength(1))
  await goToBravo(user)
  await screen.findByRole('link', { name: 'Bravo, home page' })

  await act(async () => answer.resolve(json({ draft: ACME, adjusted: [] })))
  expect(await findMessage('Everyone at Acme sees it now.')).toBeInTheDocument()
  const changes = calls.filter(({ key }) => /^(PUT|POST) /.test(key)).map(({ key, company }) => [key, company])
  expect(changes).toEqual([
    ['PUT /api/look/draft', COMPANY],
    ['POST /api/look/publish', COMPANY],
  ])
})

test('going to another company while the look is published leaves the page the look of the second one', async () => {
  const answer = Promise.withResolvers<Response>()
  const { user, sent } = await open(ACME, { ...twoCompanies, 'POST /api/look/publish': () => answer.promise })
  await user.click(publish())
  await waitFor(() => expect(sent('POST /api/look/publish')).toHaveLength(1))
  await goToBravo(user)
  await screen.findByRole('link', { name: 'Bravo, home page' })

  await act(async () => answer.resolve(json({ version: 2 })))
  expect(await findMessage('Everyone at Acme sees it now.')).toBeInTheDocument()
  // Whatever the page still asks for has its answer.
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
  expect(screen.getByRole('link', { name: 'Bravo, home page' })).toBeInTheDocument()
  expect(pageColour()).toBe(VIOLET)
})

test('the look on screen stays while the one that was just published is on its way', async () => {
  const answer = Promise.withResolvers<Response>()
  let isPublished = false
  const { user } = await open(ACME, {
    'GET /api/look': () => (isPublished ? answer.promise : json(publishedLook({ name: 'Acme', primary: TEAL }))),
    'POST /api/look/publish': () => {
      isPublished = true
      return json({ version: 2 })
    },
  })
  await user.click(publish())
  await findMessage('Look published')
  expect(screen.getByRole('link', { name: 'Acme, home page' })).toBeInTheDocument()
  await act(async () => answer.resolve(json(publishedLook({ name: 'Acme Lyon', primary: VIOLET }))))
  expect(await screen.findByRole('link', { name: 'Acme Lyon, home page' })).toBeInTheDocument()
  expect(pageColour()).toBe(VIOLET)
})

test('a look that is refused is not published, and what was typed stays', async () => {
  const { user, sent } = await open(ACME, {
    'PUT /api/look/draft': () => json({ code: 'UNKNOWN_IMAGE' }, 422),
  })
  await user.click(publish())
  expect(await screen.findByText(/One of the images no longer exists/)).toBeInTheDocument()
  expect(sent('POST /api/look/publish')).toEqual([])
  expect(screen.getByRole('textbox', { name: 'Name shown' })).toHaveValue('Acme')
})

test('a name that cannot be used is refused where it is typed, and nothing is sent', async () => {
  const { user, sent } = await open(ACME)
  const name = screen.getByRole('textbox', { name: 'Name shown' })
  for (const wrong of ['', 'https://acme.example']) {
    await user.clear(name)
    if (wrong) await user.type(name, wrong)
    await user.click(publish())
    expect(name).toBeInvalid()
    expect(name).toHaveFocus()
    expect(name).toHaveAccessibleDescription(/without a web address/)
  }
  const welcome = screen.getByRole('textbox', { name: /^Welcome text/ })
  await user.clear(name)
  await user.type(name, 'Acme')
  await user.click(welcome)
  await user.paste('a'.repeat(301))
  await user.click(publish())
  expect(welcome).toBeInvalid()
  expect(welcome).toHaveFocus()
  expect(name).toBeValid()
  expect(sent('PUT /api/look/draft')).toEqual([])
})

test('an image is sent for its place, shown once it has arrived, and published with the rest', async () => {
  const answer = Promise.withResolvers<Response>()
  const kinds: (string | null)[] = []
  const { user, sent } = await open(ACME, {
    'POST /api/look/assets': (_body, request) => {
      kinds.push(new URL(request.url).searchParams.get('kind'))
      return answer.promise
    },
  })
  const dark = groupOf('Logo for dark screens')
  await user.upload(fileOf('Logo for dark screens'), png())
  await waitFor(() => expect(kinds).toEqual(['logo-dark']))
  expect(within(dark).queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument()
  // Until the image has its id, the look would be published without it.
  expect(publish()).toBeDisabled()

  await act(async () => answer.resolve(json({ id: SENT, width: 600, height: 160 }, 201)))
  expect(await within(dark).findByRole('button', { name: 'Remove' })).toBeInTheDocument()
  expect(within(dark).getByRole('img')).toHaveAttribute('src', expect.stringMatching(/^blob:/))
  await user.click(publish())
  await waitFor(() => expect(sent('PUT /api/look/draft')).toHaveLength(1))
  expect(sent('PUT /api/look/draft')[0]).toMatchObject({ assets: { 'logo-light': LOGO, 'logo-dark': SENT } })
})

test('an image that cannot be used is refused beside its place, with what to do', async () => {
  const { user, sent } = await open(ACME, {
    'POST /api/look/assets': () => json({ code: 'UNSUPPORTED_MEDIA_TYPE' }, 415),
  })
  const icon = groupOf('Tab icon')
  await user.upload(fileOf('Tab icon'), png(2_000_001))
  expect(within(icon).getByRole('alert')).toHaveTextContent('This image is larger than 2 MB. Choose a smaller one.')
  expect(sent('POST /api/look/assets')).toEqual([])

  await user.upload(fileOf('Tab icon'), png())
  expect(await within(icon).findByText(/Choose a PNG, JPEG or WebP image/)).toBeInTheDocument()
  expect(within(icon).queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument()
})

test('an image can be taken away', async () => {
  const { user, sent } = await open(ACME)
  const light = groupOf('Logo for light screens')
  await user.click(within(light).getByRole('button', { name: 'Remove' }))
  expect(within(light).getByRole('button', { name: 'Add yours, for light screens' })).toHaveFocus()
  await user.click(publish())
  await waitFor(() => expect(sent('PUT /api/look/draft')).toEqual([{ ...ACME, assets: NO_IMAGE }]))
})

test('returning to the look of Reimbear asks first, then takes everything away', async () => {
  const { user, sent } = await open(ACME, { 'POST /api/look/reset': () => json({ version: 0 }) })
  const reset = screen.getByRole('button', { name: 'Return to the Reimbear look' })
  await user.click(reset)
  await user.click(screen.getByRole('button', { name: 'Keep the look of Acme' }))
  expect(sent('POST /api/look/reset')).toEqual([])

  await user.click(reset)
  await user.click(screen.getByRole('button', { name: 'Return to Reimbear' }))
  expect(await findMessage('The look of Reimbear is back.')).toBeInTheDocument()
  // The buttons that led here are gone.
  expect(screen.getByRole('heading', { level: 1, name: 'Look' })).toHaveFocus()
  expect(screen.getByRole('textbox', { name: 'Name shown' })).toHaveValue('Reimbear')
  expect(screen.getByRole('button', { name: 'Add yours, for light screens' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Return to the Reimbear look' })).not.toBeInTheDocument()
})

test('a refused return leaves the look as it is', async () => {
  const { user } = await open(ACME, { 'POST /api/look/reset': () => json({ code: 'FORBIDDEN' }, 403) })
  await user.click(screen.getByRole('button', { name: 'Return to the Reimbear look' }))
  const dialog = screen.getByRole('dialog')
  await user.click(within(dialog).getByRole('button', { name: 'Return to Reimbear' }))
  expect(await within(dialog).findByRole('alert')).toBeInTheDocument()
  await user.click(within(dialog).getByRole('button', { name: 'Keep the look of Acme' }))
  expect(screen.getByRole('textbox', { name: 'Name shown' })).toHaveValue('Acme')
})

test('a company that chose nothing starts from Reimbear, and keeps nothing of it as its own choice', async () => {
  const { user, sent } = await open(REIMBEAR)
  expect(screen.getByRole('textbox', { name: 'Name shown' })).toHaveValue('Reimbear')
  expect(alerts()).toEqual([])
  expect(screen.queryByRole('button', { name: 'Return to the Reimbear look' })).not.toBeInTheDocument()
  await user.click(publish())
  await waitFor(() => expect(sent('PUT /api/look/draft')).toEqual([REIMBEAR]))
})

test('a page that cannot be loaded says why, and asks again', async () => {
  let isBack = false
  mockApi({
    'GET /api/setup': () => json({ setupNeeded: false, signups: 'closed' }),
    'GET /api/session': () => json({ user: ada, method: 'password+totp', next: null, ssoCompanyId: null }),
    'GET /api/companies': () =>
      json({ companies: [{ id: COMPANY, name: 'Acme', roles: ['admin'], ssoRequired: false }] }),
    'GET /api/companies/current': () => json({}),
    'GET /api/look/draft': () => (isBack ? json({ draft: REIMBEAR, adjusted: [] }) : json({ code: 'UNKNOWN' }, 502)),
  })
  renderApp('/settings/look')
  const again = await screen.findByRole('button', { name: 'Try again' })
  isBack = true
  await userEvent.click(again)
  expect(await screen.findByRole('textbox', { name: 'Name shown' })).toBeInTheDocument()
})

test.each(['en', 'fr', 'de', 'it'])('the page passes the accessibility rules (%s)', async (language) => {
  await open(ACME)
  await act(() => i18n.changeLanguage(language))
  expect(document.body.textContent).not.toMatch(/configure\.look|\{\{/)
  expect(await axeViolations(document.body, { wholePage: true })).toEqual([])
})
