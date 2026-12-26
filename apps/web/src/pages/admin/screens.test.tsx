import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { acme, ada, HAPPY_ANSWERS, signedInAsAda, signedInAsEve } from '../../../test/acme-answers.ts'
import { json, mockApi } from '../../../test/api-mock.ts'
import { axeViolations } from '../../../test/axe.ts'
import { renderApp } from '../../../test/render-app.tsx'
import { api } from '../../api/client.ts'
import { PATHS } from '../../app/paths.ts'
import { i18n, LANGUAGES } from '../../i18n/index.ts'

const ADMIN_SCREENS = {
  Home: PATHS.home,
  Members: PATHS.members,
  Company: PATHS.companySettings,
  'Single sign-on': PATHS.ssoSettings,
  'Add a provider': `${PATHS.ssoSettings}?add`,
  Activity: PATHS.activity,
  Account: PATHS.account,
}

const loaded = async (container: HTMLElement) => {
  await screen.findByRole('heading', { level: 1 })
  await expect.poll(() => container.querySelector('main [class*="loading"]')).toBeNull()
}

test.each(Object.entries(ADMIN_SCREENS))('%s passes the accessibility rules', async (_name, address) => {
  mockApi(HAPPY_ANSWERS)
  const { container } = renderApp(address)
  await loaded(container)
  expect(await axeViolations(container, { wholePage: true })).toEqual([])
})

test.each(Object.keys(LANGUAGES))('no page shows the name of a text in place of the text, in "%s"', async (locale) => {
  const session = await HAPPY_ANSWERS['GET /api/session']().json()
  for (const address of Object.values(ADMIN_SCREENS)) {
    mockApi({
      ...HAPPY_ANSWERS,
      'GET /api/session': () => json({ ...session, user: { ...session.user, locale } }),
    })
    const { container, unmount } = renderApp(address)
    await loaded(container)
    await expect.poll(() => i18n.language).toBe(locale)
    expect(container).not.toHaveTextContent(/\b(admin|shell|common)\.[a-z]/)
    expect(container).not.toHaveTextContent('{{')
    unmount()
  }
})

/** The one alert of the page itself. Another waits, empty, for the messages at the edge of the screen. */
const alertOfPage = async () => within(await screen.findByRole('main')).findByRole('alert')

const RESTRICTED = [
  [PATHS.members, 'Members'],
  [PATHS.companySettings, 'Company'],
  [PATHS.ssoSettings, 'Single sign-on'],
  [PATHS.activity, 'Activity'],
] as const
/** What the frame asks for. A page that asks for more fails the test, which has no answer for it. */
const expectRefusal = async () => {
  expect(await alertOfPage()).toHaveTextContent('Your roles do not allow this.')
  expect(within(screen.getByRole('main')).queryByRole('button')).not.toBeInTheDocument()
}

test.each(RESTRICTED)('%s tells someone whose roles do not allow it, and asks for nothing', async (address) => {
  mockApi(signedInAsEve)
  renderApp(address)
  await expectRefusal()
})

test.each(RESTRICTED)('%s is taken away from someone who loses the right while it is open', async (address, title) => {
  let roles = ['admin']
  mockApi({
    ...HAPPY_ANSWERS,
    'GET /api/companies': () => json({ companies: [{ ...acme, roles }] }),
    'GET /api/sso/providers/x': () => json({ code: 'FORBIDDEN' }, 403),
  })
  const { container } = renderApp(address)
  await loaded(container)
  expect(within(screen.getByRole('main')).queryAllByRole('button')).not.toHaveLength(0)
  roles = ['employee']
  await act(async () => void (await (api.GET as (path: string) => Promise<unknown>)('/api/sso/providers/x')))
  await expectRefusal()
  expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument()
  expect(screen.queryByRole('table')).not.toBeInTheDocument()
})

test('a dialog goes with the page of someone who loses the right', async () => {
  let roles = ['admin']
  mockApi({
    ...HAPPY_ANSWERS,
    'GET /api/companies': () => json({ companies: [{ ...acme, roles }] }),
    [`DELETE /api/members/${ada.id}`]: () => json({ code: 'FORBIDDEN' }, 403),
  })
  renderApp(PATHS.members)
  await userEvent.click(await screen.findByRole('button', { name: 'Remove Ada Admin' }))
  roles = ['employee']
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  await expectRefusal()
  expect(screen.queryByText('ada@acme.test')).not.toBeInTheDocument()
})

test.each(RESTRICTED)('%s tells someone without a company so, and asks for nothing', async (address, title) => {
  mockApi({ ...signedInAsAda, 'GET /api/companies': () => json({ companies: [] }) })
  renderApp(address)
  expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
  const main = screen.getByRole('main')
  expect(main).toHaveTextContent(`${title}You are not a member of a company at the moment.`)
  expect(within(main).queryByRole('button')).not.toBeInTheDocument()
})
