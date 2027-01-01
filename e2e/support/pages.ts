import { readFile } from 'node:fs/promises'
import { AxeBuilder } from '@axe-core/playwright'
import { type Locator, type Page, test } from '@playwright/test'
import { registerSamlClient, samlSettingsOf } from '../../apps/api/test/support/keycloak.ts'
import { mailboxAt } from '../../apps/api/test/support/mailpit.ts'
import { PATHS } from '../../apps/web/src/app/paths.ts'
import { isInstallation, sharedEnvironment } from './environment.ts'
import { expect, whereIs } from './test.ts'
import { nextCode } from './totp.ts'

// What a person does in the app, one function for each step. A step ends on a page that it has checked.

const { installations, mailApiUrl, keycloak } = sharedEnvironment()
const mailbox = mailboxAt(mailApiUrl)

// ---------------------------------------------------------------------------------------------------------------------
// Any page
// ---------------------------------------------------------------------------------------------------------------------

/** The paths of the pages that `checkPage` has checked. */
export const checkedPaths = new Set<string>()

const SIZES = [
  { width: 1280, height: 800 },
  // The narrowest phones that are sold.
  { width: 360, height: 740 },
] as const
const MODES = ['light', 'dark'] as const
const TARGET_SIZE = 'target-size'
const RULES = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

/**
 * Checks the page on screen, known by its main heading: no accessibility rule is broken, wide and narrow, in light and
 * in dark, and nothing makes it scroll sideways.
 */
export async function checkPage(page: Page, heading: string | RegExp): Promise<void> {
  await reach(page, heading)
  await followSystemMode(page)
  for (const size of SIZES) {
    await page.setViewportSize(size)
    for (const colorScheme of MODES) {
      await page.emulateMedia({ colorScheme })
      await settle(page)
      const where = `${new URL(page.url()).pathname} at ${size.width} pixels in ${colorScheme}`
      const broken = await brokenRules(page)
      expect(broken, `the accessibility of ${where}`).toEqual([])
      expect(await sidewaysOverflow(page), `pixels too wide: ${where}`).toBe(0)
    }
  }
  await page.setViewportSize(SIZES[0])
  await page.emulateMedia({ colorScheme: MODES[0] })
  checkedPaths.add(new URL(page.url()).pathname)
}

async function brokenRules(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(RULES).analyze()
  const broken = []
  for (const { id, nodes } of violations) {
    for (const { target, failureSummary } of nodes) {
      if (id === TARGET_SIZE && (await isLargeEnoughInView(page, target.join(' ')))) continue
      broken.push({ id, target, failureSummary })
    }
  }
  return broken
}

/**
 * Asks about the size of a target again, in the middle of the screen. A bar that stays at the bottom covers a part of
 * whatever is there, and the person only has to scroll.
 */
async function isLargeEnoughInView(page: Page, target: string): Promise<boolean> {
  await page.locator(target).evaluate((element) => element.scrollIntoView({ block: 'center' }))
  const { violations } = await new AxeBuilder({ page }).include(target).withRules(TARGET_SIZE).analyze()
  await page.evaluate(() => scrollTo(0, 0))
  return violations.length === 0
}

/** Waits for the page with this main heading. When it does not come, says which one did. */
export async function reach(page: Page, heading: string | RegExp): Promise<void> {
  try {
    await expect(page.getByRole('heading', { level: 1, name: heading, exact: true })).toBeVisible()
  } catch {
    throw new Error(`Expected the page “${heading}”, and reached ${await whereIs(page)}`)
  }
}

/** Lets the page take the mode of the device, which the checks change. The app remembers it for the next pages. */
async function followSystemMode(page: Page): Promise<void> {
  const root = page.locator('html')
  if ((await root.getAttribute('data-theme')) === 'system') return
  // The input itself cannot be pressed: it is hidden under its icon.
  const system = page.getByRole('radiogroup', { name: 'Appearance' }).first().getByRole('radio', { name: 'System' })
  await system.check({ force: true })
  await expect(root).toHaveAttribute('data-theme', 'system')
}

/** Waits until the page has its content and nothing moves. A colour on its way to another one has no contrast yet. */
export async function settle(page: Page): Promise<void> {
  await expect(page.getByText('Loading', { exact: true })).toHaveCount(0)
  await page.evaluate(async () => {
    // The first frame applies the new size and mode, and the second shows what the app made of them.
    for (let frame = 0; frame < 2; frame++) await new Promise(requestAnimationFrame)
    // A spinner never ends, and neither does what moves in a part that is folded away: the browser does not advance it.
    const passing = document.getAnimations().filter(({ effect }) => {
      if (!(effect instanceof KeyframeEffect) || effect.getComputedTiming().endTime === Infinity) return false
      return effect.target?.checkVisibility() ?? false
    })
    await Promise.allSettled(passing.map(({ finished }) => finished))
  })
}

export function sidewaysOverflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
}

/** Opens a page from the menu, by the name that the menu gives it. */
export async function openFromMenu(page: Page, name: string): Promise<void> {
  // The menu can say after the name how much waits there.
  const link = page.getByRole('link', { name: new RegExp(`^${name}( \\d+ waiting)?$`) })
  await page.getByRole('navigation', { name: 'Main navigation' }).locator(link).click()
}

/** Checks the choices with these names in a group of checkboxes, and no other one. */
async function choose(group: Locator, names: readonly string[]): Promise<void> {
  for (const name of names) await expect(group.getByRole('checkbox', { name, exact: true })).toBeVisible()
  for (const box of await group.getByRole('checkbox').all()) await box.setChecked(false)
  for (const name of names) await group.getByRole('checkbox', { name, exact: true }).setChecked(true)
}

/** Waits for the short message that confirms a change. */
export async function confirmed(page: Page, message: string | RegExp): Promise<void> {
  await expect(page.getByRole('region', { name: 'Notifications' }).getByText(message).first()).toBeVisible()
}

// ---------------------------------------------------------------------------------------------------------------------
// Emails
// ---------------------------------------------------------------------------------------------------------------------

/** The newest email of an address, once one came that holds these words. */
export async function emailFor(email: string, words: RegExp): Promise<string> {
  const find = async () => (await mailbox.textsFor(email)).find((text) => words.test(text))
  await expect.poll(find, { message: `an email for ${email} with ${words}`, timeout: 30_000 }).toBeDefined()
  return (await find()) ?? ''
}

/** Every email of an address, the newest first. */
export const emailsFor = (email: string): Promise<string[]> => mailbox.textsFor(email)

/** The address of the server of the test that runs. */
const origin = () => test.info().project.use.baseURL ?? ''

/** The link to a page of the app in the newest email of an address, once it has arrived. */
async function linkFor(email: string, path: string): Promise<string> {
  const link = new RegExp(`${RegExp.escape(origin() + path)}#\\S+`)
  const find = async () => link.exec(await mailbox.latestTextFor(email).catch(() => ''))?.[0]
  await expect.poll(find, { message: `an email for ${email} with a link to ${path}`, timeout: 30_000 }).toBeDefined()
  return (await find()) ?? ''
}

export const invitationLinkFor = (email: string): Promise<string> => linkFor(email, PATHS.invitation)

export const resetLinkFor = (email: string): Promise<string> => linkFor(email, PATHS.resetPassword)

// ---------------------------------------------------------------------------------------------------------------------
// Before sign-in
// ---------------------------------------------------------------------------------------------------------------------

/** What the installation of the test that runs asks for before its first company. */
const setupToken = () => {
  const name = test.info().project.name
  return (isInstallation(name) && installations[name].server.SETUP_TOKEN) || ''
}

/** Makes the first company of the installation, and its administrator. Without a country, the proposed one stays. */
export async function setUpCompany(
  page: Page,
  answers: { company: string; country: string | null; name: string; email: string; password: string },
): Promise<void> {
  await page.goto('/')
  await checkPage(page, 'Set up Reimbear')
  await page.getByLabel('Setup token').fill(setupToken())
  await page.getByLabel('Company name').fill(answers.company)
  if (answers.country !== null) await page.getByLabel('Country').selectOption({ label: answers.country })
  await page.getByLabel('Your name').fill(answers.name)
  await page.getByLabel('Email').fill(answers.email)
  await page.getByLabel('Password', { exact: true }).fill(answers.password)
  await page.getByRole('button', { name: 'Create the company' }).click()
  await checkPage(page, 'Set up your second factor')
}

/** Sets up the second factor that a new account owes, and saves the recovery codes. Returns the secret of the app. */
export async function enrolSecondFactor(page: Page): Promise<string> {
  const secret = (await page.getByRole('main').locator('code').innerText()).replaceAll(/\s/g, '')
  await page.getByLabel('Code from your app').fill(await nextCode(secret))
  await checkPage(page, 'Save your recovery codes')

  const saving = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download as a text file' }).click()
  const saved = await readFile(await (await saving).path(), 'utf8')
  for (const code of await page.getByRole('main').getByRole('listitem').allInnerTexts()) expect(saved).toContain(code)

  await page.getByLabel('I have saved these codes').check()
  await page.getByRole('button', { name: 'Continue' }).click()
  await checkPage(page, 'My expenses')
  return secret
}

/** Joins a company from the link of an invitation, with a new account. */
export async function acceptInvitation(
  page: Page,
  link: string,
  answers: { name: string; password: string },
): Promise<void> {
  await page.goto(link)
  await checkPage(page, /^Join /)
  await page.getByLabel('Your name').fill(answers.name)
  await page.getByLabel('Password', { exact: true }).fill(answers.password)
  await page.getByRole('button', { name: /^Join / }).click()
  await checkPage(page, 'Set up your second factor')
}

/** Signs in with the password and a code. The page that comes then is for the test to check: it depends on the person. */
export async function signInWithPassword(page: Page, email: string, password: string, secret: string): Promise<void> {
  await page.goto(PATHS.signIn)
  await fillInSignIn(page, email, password, secret)
}

/** Signs in on the page that is there, which can know where the person was going. */
export async function fillInSignIn(page: Page, email: string, password: string, secret: string): Promise<void> {
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await checkPage(page, 'Enter your code')
  await page.getByLabel('Code from your app').fill(await nextCode(secret))
  await expect(page.getByRole('heading', { level: 1, name: 'Enter your code' })).toHaveCount(0)
}

/** Signs in through the identity provider that the app finds for the address, as the person whom Keycloak starts with. */
export async function signInThroughSso(page: Page, email: string): Promise<void> {
  await page.goto('/')
  await checkPage(page, 'Sign in')
  await page.getByLabel('Email').fill(email)
  await page.getByRole('button', { name: "Sign in with your company's single sign-on" }).click()
  await page.getByRole('button', { name: `Sign in with ${nameOf('OpenID Connect')}` }).click()
  await signInAtKeycloak(page, email)
  await checkPage(page, 'My expenses')
}

/** Fills in the sign-in page of Keycloak. It is not ours, so it is not checked. */
async function signInAtKeycloak(page: Page, email: string): Promise<void> {
  await page.locator('#username').fill(email)
  await page.locator('#password').fill(keycloak.user.password)
  await page.locator('#kc-login').click()
}

export async function signOut(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^Account of / }).click()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
  await checkPage(page, 'Sign in')
}

/** Asks for the email that opens the choice of a new password. */
export async function askForReset(page: Page, email: string): Promise<void> {
  await page.goto(PATHS.signIn)
  await page.getByRole('link', { name: 'Forgot your password?' }).click()
  await checkPage(page, 'Forgot your password?')
  await page.getByLabel('Email').fill(email)
  await page.getByRole('button', { name: 'Send the link' }).click()
  await checkPage(page, 'Check your email')
}

/** Chooses a new password from the link of the email, and goes to the sign-in page. */
export async function resetPassword(page: Page, link: string, password: string): Promise<void> {
  await page.goto(link)
  await checkPage(page, 'Choose a new password')
  await page.getByLabel('New password', { exact: true }).fill(password)
  await page.getByLabel('New password, again').fill(password)
  await page.getByRole('button', { name: 'Change the password' }).click()
  await checkPage(page, 'Your password is changed')
  await page.getByRole('link', { name: 'Go to sign in' }).click()
  await checkPage(page, 'Sign in')
}

// ---------------------------------------------------------------------------------------------------------------------
// Administration
// ---------------------------------------------------------------------------------------------------------------------

/** Invites an address. The roles are named as the page names them. */
export async function invite(page: Page, email: string, roles: readonly string[]): Promise<void> {
  await openFromMenu(page, 'Members')
  await checkPage(page, 'Members')
  // An administrator who is alone finds the button twice.
  await page.getByRole('button', { name: 'Invite', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Email').fill(email)
  await choose(dialog, roles)
  await dialog.getByRole('button', { name: 'Send the invitation' }).click()
  await confirmed(page, `The invitation to ${email} is sent.`)
  await checkPage(page, 'Members')
}

/** Gives a member these roles and no other one. */
export async function changeRoles(page: Page, name: string, roles: readonly string[]): Promise<void> {
  // The page may have been open since before the person joined.
  await page.goto(PATHS.members)
  await page.getByRole('button', { name: `Change roles of ${name}` }).click()
  const dialog = page.getByRole('dialog')
  await choose(dialog, roles)
  await dialog.getByRole('button', { name: 'Save the roles' }).click()
  await confirmed(page, `The roles of ${name} are changed.`)
  await expect(page.getByRole('row', { name })).toContainText(roles.join(', '))
  await checkPage(page, 'Members')
}

/** Changes the language of the company. The interface stays in the language of the person who changes it. */
export async function changeCompanyLanguage(page: Page, language: string): Promise<void> {
  await openFromMenu(page, 'Company')
  const main = page.getByRole('main')
  await main.getByRole('button', { name: /^Language / }).click()
  await main.getByRole('menuitemradio', { name: language }).click()
  await main.getByRole('button', { name: 'Save' }).click()
  await confirmed(page, 'The company is saved.')
  await expect(main.getByRole('button', { name: `Language ${language}` })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await checkPage(page, 'Company')
}

/** Shows a person where they are signed in. */
export async function listSessions(page: Page): Promise<void> {
  await openFromMenu(page, 'Account')
  await expect(page.getByRole('row').filter({ hasText: 'This session' })).toContainText('Password and code')
  await checkPage(page, 'Account')
}

export async function openActivity(page: Page): Promise<void> {
  await openFromMenu(page, 'Activity')
  await expect(page.getByRole('row').nth(1)).toBeVisible()
  await checkPage(page, 'Activity')
}

// ---------------------------------------------------------------------------------------------------------------------
// Single sign-on
// ---------------------------------------------------------------------------------------------------------------------

type ProviderKind = 'OpenID Connect' | 'SAML'

/** What the company calls the provider of a kind. */
const nameOf = (kind: ProviderKind) => `Keycloak with ${kind}`

/** The part of the page that is about one provider. */
const panelOf = (page: Page, kind: ProviderKind) =>
  page.getByRole('article').filter({ has: page.getByRole('heading', { name: nameOf(kind) }) })

/** Adds Keycloak as a provider. For SAML, Keycloak then learns what the page shows, as an administrator would copy it. */
export async function addProvider(page: Page, kind: ProviderKind): Promise<void> {
  await openFromMenu(page, 'Single sign-on')
  await checkPage(page, 'Single sign-on')
  await page.getByRole('button', { name: 'Add a provider' }).click()
  await page.getByRole('tab', { name: kind }).click()
  await checkPage(page, 'Add a provider')
  const form = page.getByRole('tabpanel', { name: kind })
  await form.getByLabel('Name', { exact: true }).fill(nameOf(kind))
  if (kind === 'SAML') {
    const { entityId, ssoUrl, certificate } = await samlSettingsOf(keycloak)
    await form.getByLabel('Entity ID of the identity provider').fill(entityId)
    await form.getByLabel('Sign-in URL').fill(ssoUrl)
    await form.getByLabel('Certificates').fill(certificate)
  } else {
    await form.getByLabel('Issuer').fill(keycloak.issuer)
    await form.getByLabel('Client ID').fill(keycloak.clientId)
    await form.getByLabel('Client secret').fill(keycloak.clientSecret)
  }
  await form.getByRole('button', { name: 'Add the provider' }).click()
  await confirmed(page, `${nameOf(kind)} is added.`)
  await checkPage(page, 'Single sign-on')
  if (kind === 'SAML') {
    const shown = (name: string) => panelOf(page, kind).locator(`dt:text-is("${name}") + dd`).innerText()
    await registerSamlClient(keycloak, { entityId: await shown('Entity ID'), acsUrl: await shown('Response URL') })
  }
}

/**
 * Adds a domain to a provider and has the app look for its record, which the DNS of the tests always holds. A domain
 * that the company proved for another provider is verified from the start.
 */
export async function addAndVerifyDomain(page: Page, kind: ProviderKind, domain: string): Promise<void> {
  const panel = panelOf(page, kind)
  await panel.getByRole('button', { name: `Add a domain to ${nameOf(kind)}` }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Domain').fill(domain)
  await dialog.getByRole('button', { name: 'Add the domain' }).click()
  const verified = panel.getByText('Verified', { exact: true })
  const check = panel.getByRole('button', { name: `Check now: ${domain}` })
  await expect(verified.or(check)).toBeVisible()
  if (await check.isVisible()) {
    await checkPage(page, 'Single sign-on')
    await check.click()
  }
  await expect(verified).toBeVisible()
  await checkPage(page, 'Single sign-on')
}

/** Tests a provider: the administrator signs in at Keycloak, unless it remembers them from the test before. */
export async function testProvider(page: Page, kind: ProviderKind): Promise<void> {
  await panelOf(page, kind)
    .getByRole('button', { name: `Test ${nameOf(kind)}` })
    .click()
  const passed = page.getByText('The test passed.')
  const askedToSignIn = page.locator('#kc-login')
  await expect(passed.or(askedToSignIn)).toBeVisible()
  if (await askedToSignIn.isVisible()) await signInAtKeycloak(page, 'eve@acme.test')
  await expect(passed).toBeVisible()
  await expect(panelOf(page, kind).getByText('Tested', { exact: true })).toBeVisible()
  await checkPage(page, 'Single sign-on')
}

/** Closes the company to passwords, except for people with emergency access. */
export async function requireSso(page: Page): Promise<void> {
  await openFromMenu(page, 'Single sign-on')
  await page.getByRole('switch', { name: 'Require single sign-on' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Require it' }).click()
  await confirmed(page, 'Single sign-on is required.')
  await expect(page.getByRole('switch', { name: 'Require single sign-on' })).toBeChecked()
  await checkPage(page, 'Single sign-on')
}
