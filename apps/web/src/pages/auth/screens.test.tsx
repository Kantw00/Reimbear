import { act, screen, waitFor } from '@testing-library/react'
import { expect, test } from 'vitest'
import { json, mockApi } from '../../../test/api-mock.ts'
import { axeViolations } from '../../../test/axe.ts'
import { renderApp } from '../../../test/render-app.tsx'
import { ACME, ADA, sessionAnswers, type Visitor } from '../../../test/session-answers.ts'
import { i18n } from '../../i18n/index.ts'

type Screen = { address: string; title: string; visitor?: Visitor; setupNeeded?: boolean; fields: string[] }

const AUTH_SCREENS: Record<string, Screen> = {
  Setup: {
    address: '/setup',
    title: 'Set up Reimbear',
    setupNeeded: true,
    fields: ['Setup token', 'Company name', 'Country', 'Your name', 'Email', 'Password'],
  },
  SignIn: { address: '/sign-in', title: 'Sign in', fields: ['Email', 'Password'] },
  SecondFactor: {
    address: '/sign-in/second-factor',
    title: 'Enter your code',
    visitor: { user: ADA, next: 'second-factor' },
    fields: ['Code from your app'],
  },
  SecondFactorSetup: {
    address: '/sign-in/second-factor/setup',
    title: 'Set up your second factor',
    visitor: { user: ADA, next: 'second-factor-setup' },
    fields: ['Code from your app'],
  },
  ForgotPassword: { address: '/password/forgot', title: 'Forgot your password?', fields: ['Email'] },
  ResetPassword: {
    address: '/password/reset#token=a',
    title: 'Choose a new password',
    fields: ['New password', 'New password, again'],
  },
  VerifyEmail: { address: '/email/verify#token=a', title: 'Confirm your address', fields: ['Password'] },
  AcceptInvitation: {
    address: `/invitation#company=${ACME.id}&token=a`,
    title: 'Join Acme',
    fields: ['Your name', 'Password'],
  },
}

const HAPPY_ANSWERS = {
  'POST /api/second-factor/setup': () => json({ uri: 'otpauth://totp/a?secret=b', secret: 'JBSWY3DPEHPK3PXP' }),
  'POST /api/invitations/inspect': () => json({ companyName: 'Acme', email: ADA.email, accountExists: false }),
}

const answersOf = ({ visitor = null, setupNeeded = false }: Screen) => ({
  ...sessionAnswers(visitor, { setupNeeded }).answers,
  ...HAPPY_ANSWERS,
})

test.each(Object.entries(AUTH_SCREENS))(
  '%s passes the accessibility rules and names its fields',
  async (_name, one) => {
    mockApi(answersOf(one))
    const { container } = renderApp(one.address)
    await screen.findByRole('heading', { level: 1, name: one.title })
    for (const field of one.fields) expect(await screen.findByLabelText(field)).toBeInTheDocument()
    expect(document.title).toBe(`${one.title} – Reimbear`)
    expect(await axeViolations(container, { wholePage: true })).toEqual([])
  },
)

test.each(Object.entries(AUTH_SCREENS))('%s follows the language without losing its place', async (_name, one) => {
  mockApi(answersOf(one))
  renderApp(one.address)
  await screen.findByRole('heading', { level: 1, name: one.title })
  // A screen whose content was replaced takes the focus in an effect, which can come after its title is found.
  await act(async () => {})
  const focused = document.activeElement
  await i18n.changeLanguage('it')
  await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).not.toHaveTextContent(one.title))
  expect(document.activeElement).toBe(focused)
})
