import { PATHS } from '../apps/web/src/app/paths.ts'
import {
  acceptInvitation,
  addAndVerifyDomain,
  addProvider,
  askForReset,
  changeCompanyLanguage,
  changeRoles,
  checkedPaths,
  checkPage,
  enrolSecondFactor,
  invitationLinkFor,
  invite,
  listSessions,
  openActivity,
  requireSso,
  resetLinkFor,
  resetPassword,
  setUpCompany,
  signInThroughSso,
  signInWithPassword,
  signOut,
  testProvider,
} from './support/pages.ts'
import { expect, test } from './support/test.ts'

const PASSWORD = 'a long password for the tests'

// Each test goes on with the company that the first one makes.
test.describe.configure({ mode: 'serial' })

test('a company sets itself up, invites, changes roles and signs in through its identity provider', async ({
  page,
  browser,
}) => {
  const answers = { country: 'France', name: 'Eve Admin', email: 'eve@acme.test', password: PASSWORD }
  await setUpCompany(page, { company: 'Acme', ...answers })
  await enrolSecondFactor(page)

  await invite(page, 'nora@acme.test', ['Employee'])
  const nora = await (await browser.newContext()).newPage()
  await acceptInvitation(nora, await invitationLinkFor('nora@acme.test'), { name: 'Nora New', password: PASSWORD })
  const noraSecret = await enrolSecondFactor(nora)
  await expect(nora.getByRole('link', { name: 'Members' })).toHaveCount(0)
  await changeRoles(page, 'Nora New', ['Employee', 'Manager'])

  for (const kind of ['OpenID Connect', 'SAML'] as const) {
    await addProvider(page, kind)
    await addAndVerifyDomain(page, kind, 'acme.test')
    await testProvider(page, kind)
  }
  const visitor = await (await browser.newContext()).newPage()
  await signInThroughSso(visitor, 'new@acme.test')
  await expect(visitor.getByRole('button', { name: 'Account of New Person' })).toBeVisible()

  await requireSso(page)
  await signOut(nora)
  await signInWithPassword(nora, 'nora@acme.test', PASSWORD, noraSecret)
  await expect(nora.getByRole('main').getByRole('alert')).toContainText('This company requires single sign-on')
  await checkPage(nora, 'Acme')

  await changeCompanyLanguage(page, 'Français')
  await listSessions(page)
  await openActivity(page)
  for (const action of [
    'Company created',
    'Invitation sent',
    'Invitation accepted',
    'Roles changed',
    'Single sign-on provider added',
    'Domain verified',
    'Provider tested',
    'Member added at first sign-in',
    'Single sign-on required',
  ]) {
    await expect(page.getByRole('cell', { name: action, exact: true }).first()).toBeVisible()
  }
})

test('the password reset opens from its email', async ({ page }) => {
  await askForReset(page, 'eve@acme.test')
  await resetPassword(page, await resetLinkFor('eve@acme.test'), 'another long password')
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
})

test('at 1280 by 800 the sign-in screen with an error shows its switches without scrolling', async ({ page }) => {
  await page.goto('/sign-in?sso_error=NOT_A_MEMBER')
  await expect(page.getByText('You are not a member of this company.')).toBeVisible()
  await expect(page.getByRole('radiogroup', { name: 'Appearance' })).toBeInViewport({ ratio: 1 })
})

test('the interface speaks the language of the browser until the person chooses another', async ({ browser }) => {
  const swiss = await (await browser.newContext({ locale: 'de-CH' })).newPage()
  await swiss.goto('/sign-in')
  await expect(swiss.locator('html')).toHaveAttribute('lang', 'de')
  await swiss.getByRole('button', { name: 'Sprache: Deutsch' }).click()
  await swiss.getByRole('menuitemradio', { name: 'Italiano' }).click()
  await swiss.reload()
  await expect(swiss.locator('html')).toHaveAttribute('lang', 'it')
})

test('every screen has been checked, the confirmation of an address included', async ({ page }) => {
  await page.goto('/email/verify#token=unknown')
  await checkPage(page, 'Confirm your address')
  expect([...checkedPaths].sort()).toEqual(Object.values(PATHS).sort())
})
