import { randomUUID } from 'node:crypto'
import { type APIResponse, type Browser, type BrowserContextOptions, type Page, test } from '@playwright/test'
import type { AnyCountry, Country, Role } from '../../packages/core/src/index.ts'
import { sharedEnvironment } from './environment.ts'
import { invitationLinkFor } from './pages.ts'
import { nextCode } from './totp.ts'

// People who are ready to work, made by requests: how they come to a company is what `foundation.spec.ts` tests.

/** The address of the server of the test that runs. */
const origin = () => test.info().project.use.baseURL ?? ''
export const PASSWORD = 'a long password for the tests'

export type Person = {
  name: string
  email: string
  password: string
  /** Of their second factor. */
  secret: string
  companyId: string
  page: Page
  /** Sends a request as the web app does, in the company of the person unless `companyId` names another. */
  ask: (method: string, path: string, data?: unknown, companyId?: string) => Promise<APIResponse>
}

/** What a request that has to succeed answers. */
export async function answerOf<Answer>(asked: Promise<APIResponse>): Promise<Answer> {
  const answer = await asked
  if (!answer.ok()) throw new Error(`${answer.url()} answered ${answer.status()}: ${await answer.text()}`)
  return (await answer.json()) as Answer
}

/** Somebody at a browser of their own, who has no account yet. `device` says where it is. */
export async function visitor(
  browser: Browser,
  name: string,
  email: string,
  device: BrowserContextOptions = {},
): Promise<Person> {
  const page = await (await browser.newContext(device)).newPage()
  const person: Person = {
    name,
    email,
    password: PASSWORD,
    secret: '',
    companyId: '',
    page,
    ask: (method, path, data, companyId = person.companyId) =>
      page.request.fetch(origin() + path, {
        method,
        headers: { origin: origin(), ...(companyId && { 'x-company-id': companyId }) },
        ...(data !== undefined && { data }),
      }),
  }
  return person
}

async function enrol(person: Person): Promise<void> {
  const { secret } = await answerOf<{ secret: string }>(person.ask('POST', '/api/second-factor/setup'))
  person.secret = secret
  await answerOf(person.ask('POST', '/api/second-factor/confirm', { code: await nextCode(secret) }))
}

/** Makes the first company of the installation. Gives its administrator. */
export async function foundCompany(
  browser: Browser,
  { company, country, name, email }: { company: string; country: Country; name: string; email: string },
): Promise<Person> {
  const person = await visitor(browser, name, email)
  const token = sharedEnvironment().installations.expenses.server.SETUP_TOKEN
  const { companyId } = await answerOf<{ companyId: string }>(
    person.ask('POST', '/api/setup', {
      token,
      companyName: company,
      country,
      locale: 'en',
      name,
      email,
      password: PASSWORD,
    }),
  )
  person.companyId = companyId
  await enrol(person)
  return person
}

/** Brings somebody into the company of an administrator, with a new account. */
export async function join(
  browser: Browser,
  administrator: Person,
  { name, email, roles }: { name: string; email: string; roles: Role[] },
): Promise<Person> {
  await answerOf(administrator.ask('POST', '/api/invitations', { email, roles }, administrator.companyId))
  const invited = new URLSearchParams(new URL(await invitationLinkFor(email)).hash.slice(1))
  const person = await visitor(browser, name, email)
  person.companyId = administrator.companyId
  const account = { companyId: person.companyId, token: invited.get('token'), email, name, password: PASSWORD }
  await answerOf(person.ask('POST', '/api/invitations/accept', { ...account, locale: 'en' }))
  await enrol(person)
  return person
}

/**
 * Makes a company beside the first one, administered by somebody who has an account already. Gives its id. Its currency
 * is that of its country, unless said. Where we have no rules, `more` says what has to be said.
 */
export async function foundAnother(
  person: Person,
  name: string,
  country: AnyCountry = 'FR',
  currency?: string,
  more: { timeZone?: string; taxMode?: 'rates' | 'printed' } = {},
): Promise<string> {
  const company = { name, country, locale: 'en', ...(currency !== undefined && { currency }), ...more }
  const { id } = await answerOf<{ id: string }>(person.ask('POST', '/api/companies', company))
  return id
}

export const newId = randomUUID
