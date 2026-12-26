import { lazy } from 'react'
import type { RouteObject } from 'react-router'
import { Account } from '../pages/admin/Account.tsx'
import { ActivityLog } from '../pages/admin/ActivityLog.tsx'
import { CompanySettings } from '../pages/admin/CompanySettings.tsx'
import { Members } from '../pages/admin/Members.tsx'
import { SsoSettings } from '../pages/admin/SsoSettings.tsx'
import { AcceptInvitation } from '../pages/auth/AcceptInvitation.tsx'
import { ForgotPassword } from '../pages/auth/ForgotPassword.tsx'
import { ResetPassword } from '../pages/auth/ResetPassword.tsx'
import { SecondFactor } from '../pages/auth/SecondFactor.tsx'
import { SecondFactorSetup } from '../pages/auth/SecondFactorSetup.tsx'
import { Setup } from '../pages/auth/Setup.tsx'
import { SignIn } from '../pages/auth/SignIn.tsx'
import { VerifyEmail } from '../pages/auth/VerifyEmail.tsx'
import { NotFound } from '../pages/NotFound.tsx'
import { expenseRoutes } from './expense-routes.tsx'
import { Frame } from './Frame.tsx'
import { Guarded } from './guards.tsx'
import { PATHS } from './paths.ts'

// The component gallery and the pages that show the layouts are tools for development. The condition is settled when
// the app is built, so a production build holds neither the routes nor the pages.
const developmentRoutes: RouteObject[] =
  import.meta.env.MODE === 'development'
    ? [
        {
          path: '/dev/components',
          Component: lazy(async () => ({ default: (await import('../pages/ComponentGallery.tsx')).ComponentGallery })),
        },
        {
          path: '/dev/layouts/auth',
          Component: lazy(async () => ({
            default: (await import('../pages/dev/AuthLayoutPreview.tsx')).AuthLayoutPreview,
          })),
        },
        {
          path: '/dev/layouts/app/*',
          Component: lazy(async () => ({
            default: (await import('../pages/dev/AppShellPreview.tsx')).AppShellPreview,
          })),
        },
      ]
    : []

/**
 * Every address of the app and the page it shows. The pages under `Guarded` ask the API who is signed in; those of the
 * development tools and an unknown address do not need to know.
 */
export const routes: RouteObject[] = [
  ...developmentRoutes,
  {
    Component: Guarded,
    children: [
      { path: PATHS.setup, Component: Setup },
      { path: PATHS.signIn, Component: SignIn },
      { path: PATHS.secondFactor, Component: SecondFactor },
      { path: PATHS.secondFactorSetup, Component: SecondFactorSetup },
      { path: PATHS.forgotPassword, Component: ForgotPassword },
      { path: PATHS.resetPassword, Component: ResetPassword },
      { path: PATHS.verifyEmail, Component: VerifyEmail },
      { path: PATHS.invitation, Component: AcceptInvitation },
      {
        Component: Frame,
        children: [
          { path: PATHS.members, Component: Members },
          { path: PATHS.companySettings, Component: CompanySettings },
          { path: PATHS.ssoSettings, Component: SsoSettings },
          { path: PATHS.activity, Component: ActivityLog },
          { path: PATHS.account, Component: Account },
          ...expenseRoutes,
        ],
      },
    ],
  },
  { path: '*', Component: NotFound },
]
