/** The addresses of the app. The emails and the server know some of them too, so they do not change lightly. */
export const PATHS = {
  setup: '/setup',
  signIn: '/sign-in',
  secondFactor: '/sign-in/second-factor',
  secondFactorSetup: '/sign-in/second-factor/setup',
  forgotPassword: '/password/forgot',
  resetPassword: '/password/reset',
  verifyEmail: '/email/verify',
  invitation: '/invitation',
  home: '/',
  members: '/members',
  companySettings: '/settings/company',
  ssoSettings: '/settings/sso',
  activity: '/activity',
  account: '/account',
} as const
