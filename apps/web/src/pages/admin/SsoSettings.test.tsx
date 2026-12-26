import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import {
  ada,
  eve,
  goToBravo,
  inTwoCompanies,
  oidcProvider,
  samlProvider,
  signedInThroughSso,
  ssoOfAcme,
} from '../../../test/acme-answers.ts'
import { held, json, mockApi } from '../../../test/api-mock.ts'
import { renderApp as renderAt } from '../../../test/render-app.tsx'
import { leaveFor } from './sso/leave.ts'

vi.mock('./sso/leave.ts', () => ({ leaveFor: vi.fn() }))
beforeEach(() => vi.mocked(leaveFor).mockClear())

/** The one alert of the page itself. Another waits, empty, for the messages at the edge of the screen. */
const alertOfPage = async () => within(await screen.findByRole('main')).findByRole('alert')
const messages = () => screen.getByRole('region', { name: 'Notifications' })
const changes = (calls: { key: string; body: unknown }[]) =>
  calls.filter(({ key }) => !key.startsWith('GET')).map(({ key, body }) => [key, body])
const SAML = `/api/sso/providers/${samlProvider.id}`
const OIDC = `/api/sso/providers/${oidcProvider.id}`
const nothing = () => new Response(null, { status: 204 })
const open = async (button: string) => userEvent.click(await screen.findByRole('button', { name: button }))
const inDialog = () => within(screen.getByRole('dialog'))

test('single sign-on cannot be required before a provider is tested', async () => {
  mockApi({ ...ssoOfAcme({ tested: false }) })
  renderAt('/settings/sso')
  expect(await screen.findByRole('switch', { name: 'Require single sign-on' })).toBeDisabled()
  expect(screen.getByText('Test a provider with a verified domain first.')).toBeInTheDocument()
})

test('back from a test that passed, single sign-on can be required', async () => {
  mockApi(ssoOfAcme())
  renderAt(`/settings/sso?tested=${samlProvider.id}`)
  expect(await screen.findByText('The test passed.')).toBeInTheDocument()
  expect(screen.getByText('_reimbear-verify.acme.test')).toBeInTheDocument()
  expect(screen.getByRole('switch', { name: 'Require single sign-on' })).toBeEnabled()
  // Who can still get in when the provider fails.
  expect(screen.getByText(/At Acme, that is Ada Admin\./)).toBeInTheDocument()
  expect(within(screen.getByRole('main')).getByRole('link', { name: 'Change it in Members' })).toHaveAttribute(
    'href',
    '/members',
  )
})

test('an address that claims a test which did not happen says nothing', async () => {
  mockApi(ssoOfAcme({ tested: false }))
  renderAt(`/settings/sso?tested=${samlProvider.id}`)
  await screen.findByRole('switch')
  expect(screen.queryByText('The test passed.')).not.toBeInTheDocument()
})

test('back from a test that failed, the page says why', async () => {
  mockApi(ssoOfAcme({ tested: false }))
  renderAt('/settings/sso?test_error=ADDRESS_MISMATCH')
  const alert = await alertOfPage()
  expect(alert).toHaveTextContent('The test did not pass')
  expect(alert).toHaveTextContent('You signed in to the identity provider with another email address')
})

test('single sign-on is required after a question, and a refusal is explained there', async () => {
  let refused = true
  let ssoRequired = false
  const { calls } = mockApi({
    ...ssoOfAcme(),
    'GET /api/companies': async () => {
      const { companies } = await ssoOfAcme()['GET /api/companies']().json()
      return json({ companies: [{ ...companies[0], ssoRequired }] })
    },
    'PATCH /api/companies/current': () => {
      if (refused) return json({ code: 'EMERGENCY_ADMIN_REQUIRED' }, 409)
      ssoRequired = true
      return json({})
    },
  })
  renderAt('/settings/sso')
  await userEvent.click(await screen.findByRole('switch'))
  expect(screen.getByRole('dialog', { name: 'Require single sign-on at Acme?' })).toHaveTextContent(
    'Whoever signed in with a password loses Acme at once',
  )
  expect(changes(calls)).toEqual([])
  await userEvent.click(inDialog().getByRole('button', { name: 'Require it' }))
  expect(await inDialog().findByText(/one administrator keeps emergency access/)).toBeInTheDocument()
  expect(screen.getByRole('switch', { hidden: true })).not.toBeChecked()
  refused = false
  await userEvent.click(inDialog().getByRole('button', { name: 'Require it' }))
  await waitFor(() => expect(screen.getByRole('switch')).toBeChecked())
  expect(messages()).toHaveTextContent('Single sign-on is required.')
  expect(changes(calls).at(-1)).toEqual(['PATCH /api/companies/current', { ssoRequired: true }])
})

const YOU_LOSE = 'You will have to sign in again'
const YOU_KEEP = 'You use your emergency access from then on'
const adaWithout = { ...ada, emergencyAccess: false }
const throughSso = async () => {
  const session = await signedInThroughSso['GET /api/session']().json()
  return json({ ...session, user: { ...session.user, id: ada.userId } })
}

test.each([
  ['a password and no emergency access', [adaWithout, { ...eve, emergencyAccess: true }], {}, YOU_LOSE],
  ['a password and emergency access', [ada, eve], {}, YOU_KEEP],
  ['the identity provider', [adaWithout, eve], { 'GET /api/session': throughSso }, null],
])('before single sign-on is required, someone who came with %s reads what it does to them', async (...row) => {
  const [, members, session, title] = row
  const { calls } = mockApi({ ...ssoOfAcme(), 'GET /api/members': () => json({ members }), ...session })
  renderAt('/settings/sso')
  await userEvent.click(await screen.findByRole('switch'))
  for (const one of [YOU_LOSE, YOU_KEEP]) expect(inDialog().queryAllByText(one)).toHaveLength(one === title ? 1 : 0)
  const keepers = members.filter(({ emergencyAccess }) => emergencyAccess).map(({ name }) => name)
  expect(screen.getByRole('dialog')).toHaveTextContent(keepers[0] ?? 'Nobody has emergency access yet.')
  await userEvent.click(inDialog().getByRole('button', { name: 'Cancel' }))
  expect(screen.getByRole('switch')).not.toBeChecked()
  expect(changes(calls)).toEqual([])
})

test('the rule is lifted at once', async () => {
  let ssoRequired = true
  const { calls } = mockApi({
    ...ssoOfAcme(),
    'GET /api/companies': () => ssoOfAcme({ required: ssoRequired })['GET /api/companies'](),
    'PATCH /api/companies/current': () => {
      ssoRequired = false
      return json({})
    },
  })
  renderAt('/settings/sso')
  await userEvent.click(await screen.findByRole('switch'))
  await waitFor(() => expect(messages()).toHaveTextContent('Single sign-on is no longer required.'))
  expect(screen.getByRole('switch')).not.toBeChecked()
  expect(changes(calls)).toEqual([['PATCH /api/companies/current', { ssoRequired: false }]])
})

test('a test leaves for the identity provider', async () => {
  mockApi({ ...ssoOfAcme(), [`POST ${SAML}/test`]: () => json({ url: 'https://idp.test/authorize' }) })
  renderAt('/settings/sso')
  await open('Test Acme')
  await waitFor(() => expect(leaveFor).toHaveBeenCalledWith('https://idp.test/authorize'))
})

test('deleting the provider that single sign-on needs is explained in the dialog', async () => {
  mockApi({
    ...ssoOfAcme({ required: true }),
    [`DELETE ${SAML}`]: () => json({ code: 'SSO_IS_REQUIRED' }, 409),
  })
  renderAt('/settings/sso')
  await open('Delete Acme')
  expect(screen.getByRole('dialog')).toHaveTextContent('signed out at once')
  await userEvent.click(inDialog().getByRole('button', { name: 'Delete' }))
  expect(await inDialog().findByRole('alert')).toHaveTextContent('Add a second provider with the new settings, test it')
})

test('a provider is disabled after a question, and enabled without one', async () => {
  const provider = { ...samlProvider, enabled: true }
  const { calls } = mockApi({
    ...ssoOfAcme(),
    'GET /api/sso/providers': () => json({ providers: [provider] }),
    [`PATCH ${SAML}`]: (body) => json(Object.assign(provider, body)),
  })
  renderAt('/settings/sso')
  await open('Disable Acme')
  await userEvent.click(inDialog().getByRole('button', { name: 'Disable' }))
  await waitFor(() => expect(messages()).toHaveTextContent('Acme is disabled.'))
  // What is disabled can neither be tested nor required.
  await open('Enable Acme')
  await waitFor(() => expect(messages()).toHaveTextContent('Acme is enabled.'))
  expect(changes(calls)).toEqual([
    [`PATCH ${SAML}`, { enabled: false }],
    [`PATCH ${SAML}`, { enabled: true }],
  ])
})

test('before a provider stops, the page says how many people it alone lets in, and what they do then', async () => {
  let provider: object = { ...samlProvider, onlyWayFor: 3 }
  mockApi({ ...ssoOfAcme(), 'GET /api/sso/providers': () => json({ providers: [provider] }) })
  const { unmount } = renderAt('/settings/sso')
  for (const action of ['Disable Acme', 'Delete Acme']) {
    await open(action)
    expect(screen.getByRole('dialog')).toHaveTextContent('3 people sign in only through Acme and have no password.')
    expect(screen.getByRole('dialog')).toHaveTextContent('They get an email that says how to choose one')
    await userEvent.click(inDialog().getByRole('button', { name: 'Cancel' }))
  }
  unmount()
  provider = samlProvider
  renderAt('/settings/sso')
  await open('Disable Acme')
  expect(screen.getByRole('dialog')).not.toHaveTextContent('no password')
})

test('a domain is added, checked and removed', async () => {
  const [verified, pending] = samlProvider.domains
  const { calls } = mockApi({
    ...ssoOfAcme(),
    [`POST ${SAML}/domains`]: () => json({ code: 'DOMAIN_INVALID' }, 422),
    [`POST ${SAML}/verify-domain`]: () => json({ code: 'DOMAIN_RECORD_NOT_FOUND' }, 409),
    [`DELETE ${SAML}/domains/${verified?.id}`]: nothing,
  })
  renderAt('/settings/sso')
  await open('Check now: acme.test')
  expect(await alertOfPage()).toHaveTextContent('The DNS record was not found.')

  await open('Add a domain to Acme')
  await userEvent.type(inDialog().getByRole('textbox', { name: 'Domain' }), 'not a domain')
  await userEvent.click(inDialog().getByRole('button', { name: 'Add the domain' }))
  await waitFor(() =>
    expect(inDialog().getByRole('textbox', { name: 'Domain' })).toHaveAccessibleDescription(
      /This domain cannot be used/,
    ),
  )
  await userEvent.click(inDialog().getByRole('button', { name: 'Cancel' }))

  await open('Remove acme.example')
  expect(screen.getByRole('dialog')).toHaveTextContent('can no longer sign in through Acme')
  await userEvent.click(inDialog().getByRole('button', { name: 'Remove' }))
  await waitFor(() => expect(messages()).toHaveTextContent('acme.example is removed.'))
  expect(changes(calls)).toEqual([
    [`POST ${SAML}/verify-domain`, { domain: pending?.domain }],
    [`POST ${SAML}/domains`, { domain: 'not a domain' }],
    [`DELETE ${SAML}/domains/${verified?.id}`, undefined],
  ])
})

test('what goes into the identity provider can be copied', async () => {
  mockApi(ssoOfAcme())
  renderAt('/settings/sso')
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Copy: Response URL' }))
  await waitFor(() => expect(messages()).toHaveTextContent('Copied: Response URL.'))
  expect(await navigator.clipboard.readText()).toBe(samlProvider.saml.acsUrl)
})

test('a certificate that expires within 30 days is a warning, with what to do', async () => {
  const soon = new Date(Date.now() + 17 * 86_400_000 - 60_000).toISOString()
  const [certificate] = samlProvider.saml.certificates
  const provider = {
    ...samlProvider,
    saml: { ...samlProvider.saml, certificates: [{ ...certificate, expiresAt: soon }] },
  }
  mockApi(ssoOfAcme({ provider }))
  renderAt('/settings/sso')
  const alert = await alertOfPage()
  expect(alert).toHaveTextContent('CN=Acme sign-in expires in 17 days')
  expect(alert).toHaveTextContent('nobody can sign in through Acme')
  expect(screen.getByText('17 days left')).toBeInTheDocument()
})

const paste = async (field: HTMLElement, text: string) => {
  await userEvent.click(field)
  await userEvent.paste(text)
}
const PEM = (body: string) => `-----BEGIN CERTIFICATE-----\n${body}\n-----END CERTIFICATE-----`

test('a SAML provider is added with one certificate for each block that was pasted', async () => {
  const { calls } = mockApi({ ...ssoOfAcme(), 'POST /api/sso/providers': () => json(samlProvider, 201) })
  const { location } = renderAt('/settings/sso')
  await open('Add a provider')
  expect(await screen.findByRole('heading', { level: 1, name: 'Add a provider' })).toHaveFocus()
  await userEvent.click(screen.getByRole('button', { name: 'Add the provider' }))
  expect(screen.getByRole('textbox', { name: 'Name' })).toHaveAccessibleDescription(/Fill in this field\./)
  expect(changes(calls)).toEqual([])

  await paste(screen.getByRole('textbox', { name: 'Name' }), 'Acme')
  await paste(screen.getByRole('textbox', { name: 'Entity ID of the identity provider' }), ' https://idp.test/saml ')
  await paste(screen.getByRole('textbox', { name: 'Sign-in URL' }), 'https://idp.test/saml/sign-in')
  await paste(screen.getByRole('textbox', { name: 'Certificates' }), `${PEM('b2xk')}\n\n${PEM('bmV3')}\n`)
  await userEvent.click(screen.getByRole('button', { name: 'Add the provider' }))
  await waitFor(() => expect(location()).toBe('/settings/sso'))
  expect(messages()).toHaveTextContent('Acme is added.')
  expect(changes(calls)).toEqual([
    [
      'POST /api/sso/providers',
      {
        kind: 'saml',
        name: 'Acme',
        idpEntityId: 'https://idp.test/saml',
        ssoUrl: 'https://idp.test/saml/sign-in',
        requireSigned: 'assertion',
        emailAttribute: null,
        nameAttribute: null,
        autoProvision: true,
        certificates: [PEM('b2xk'), PEM('bmV3')],
      },
    ],
  ])
})

test('an OpenID Connect provider is added with its secret', async () => {
  const { calls } = mockApi({
    ...ssoOfAcme(),
    'POST /api/sso/providers': () => json({ code: 'OIDC_DISCOVERY_FAILED' }, 422),
  })
  renderAt('/settings/sso?add')
  await userEvent.click(await screen.findByRole('tab', { name: 'OpenID Connect' }))
  await paste(screen.getByRole('textbox', { name: 'Name' }), 'Nordic')
  await paste(screen.getByRole('textbox', { name: 'Issuer' }), 'https://login.nordic.test')
  await paste(screen.getByRole('textbox', { name: 'Client ID' }), 'reimbear')
  await paste(screen.getByLabelText('Client secret'), 'the secret of a test')
  await userEvent.click(screen.getByRole('button', { name: 'Add the provider' }))
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: 'Issuer' })).toHaveAccessibleDescription(
      /The settings of the identity provider could not be read/,
    ),
  )
  expect(changes(calls)).toEqual([
    [
      'POST /api/sso/providers',
      {
        kind: 'oidc',
        name: 'Nordic',
        issuer: 'https://login.nordic.test',
        clientId: 'reimbear',
        clientSecret: 'the secret of a test',
        emailClaim: null,
        autoProvision: true,
      },
    ],
  ])
})

test('editing a provider without typing a secret sends no secret', async () => {
  const { calls } = mockApi({ ...ssoOfAcme({ provider: oidcProvider }), [`PATCH ${OIDC}`]: () => json(oidcProvider) })
  renderAt('/settings/sso')
  await open('Edit Acme Nordic')
  expect(await screen.findByRole('heading', { level: 1, name: 'Edit Acme Nordic' })).toBeInTheDocument()
  expect(screen.getByLabelText('Client secret')).toHaveValue('')
  await paste(screen.getByRole('textbox', { name: 'Name' }), ' and Baltic')
  // A name is not part of the exchange: the test still holds.
  expect(screen.queryByText(/clears the test/)).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Save the provider' }))
  await waitFor(() => expect(messages()).toHaveTextContent('Acme Nordic and Baltic is saved.'))
  expect(changes(calls)).toEqual([[`PATCH ${OIDC}`, { name: 'Acme Nordic and Baltic' }]])
})

test('a change that clears the test says so first, and the issuer of a provider in use stays', async () => {
  mockApi({
    ...ssoOfAcme({ provider: oidcProvider }),
    [`PATCH ${OIDC}`]: () => json({ code: 'PROVIDER_HAS_IDENTITIES' }, 409),
  })
  renderAt(`/settings/sso?edit=${oidcProvider.id}`)
  const issuer = await screen.findByRole('textbox', { name: 'Issuer' })
  await paste(issuer, '/new')
  expect(screen.getByText(/This change clears the test\./)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Save the provider' }))
  await waitFor(() => expect(issuer).toHaveAccessibleDescription(/People already sign in through this provider/))
})

test('a certificate is renewed in the form, and the last one stays', async () => {
  const [first] = samlProvider.saml.certificates
  const old = { id: 'b'.repeat(64), subject: 'CN=Old', expiresAt: '2036-01-01T12:00:00.000Z' }
  const saml = { ...samlProvider.saml, certificates: [first] }
  const { calls } = mockApi({
    ...ssoOfAcme(),
    'GET /api/sso/providers': () => json({ providers: [{ ...samlProvider, saml }] }),
    [`POST ${SAML}/certificates`]: () => json({ code: 'CERTIFICATE_INVALID' }, 422),
    [`DELETE ${SAML}/certificates/${old.id}`]: nothing,
  })
  const { unmount } = renderAt(`/settings/sso?edit=${samlProvider.id}`)
  await paste(await screen.findByRole('textbox', { name: /^Add a certificate/ }), PEM('bmV3'))
  expect(screen.queryByRole('button', { name: /^Remove CN=/ })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Save the provider' }))
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: /^Add a certificate/ })).toHaveAccessibleDescription(
      /This certificate cannot be used/,
    ),
  )
  expect(changes(calls)).toEqual([[`POST ${SAML}/certificates`, { certificate: PEM('bmV3') }]])
  unmount()

  saml.certificates = [old, first] as typeof saml.certificates
  const { location } = renderAt(`/settings/sso?edit=${samlProvider.id}`)
  await open('Remove CN=Old, which expires on 1 January 2036')
  await userEvent.click(inDialog().getByRole('button', { name: 'Remove' }))
  await waitFor(() => expect(messages()).toHaveTextContent('The certificate is removed.'))
  expect(changes(calls).at(-1)).toEqual([`DELETE ${SAML}/certificates/${old.id}`, undefined])
  // The answer to the dialog is not a press on "Save": the form stays.
  expect(messages()).not.toHaveTextContent('is saved')
  expect(location()).toBe(`/settings/sso?edit=${samlProvider.id}`)
})

test('the rest of a provider is not sent to a company that was chosen meanwhile', async () => {
  const adding = held(() => json({}, 201))
  const { calls } = mockApi({ ...ssoOfAcme(), ...inTwoCompanies, [`POST ${SAML}/certificates`]: adding.answer })
  const { location } = renderAt(`/settings/sso?edit=${samlProvider.id}`)
  await paste(await screen.findByRole('textbox', { name: /^Add a certificate/ }), PEM('bmV3'))
  await paste(screen.getByRole('textbox', { name: 'Name' }), ' Group')
  await userEvent.click(screen.getByRole('button', { name: 'Save the provider' }))
  await goToBravo()
  adding.release()
  await waitFor(() => expect(messages()).toHaveTextContent('You went to another company before all of this was saved.'))
  expect(changes(calls).map(([key]) => key)).toEqual([`POST ${SAML}/certificates`])
  expect(location()).toBe(`/settings/sso?edit=${samlProvider.id}`)
})

test('without a provider, the page says what one is', async () => {
  mockApi({ ...ssoOfAcme(), 'GET /api/sso/providers': () => json({ providers: [] }) })
  renderAt('/settings/sso')
  expect(await screen.findByRole('heading', { name: 'No provider yet' })).toBeInTheDocument()
  expect(screen.getByRole('switch')).toBeDisabled()
})

test('when nobody has emergency access, the page says so', async () => {
  mockApi({ ...ssoOfAcme(), 'GET /api/members': () => json({ members: [{ ...ada, emergencyAccess: false }] }) })
  renderAt('/settings/sso')
  expect(await screen.findByText(/At Acme, nobody has it yet\./)).toBeInTheDocument()
})
