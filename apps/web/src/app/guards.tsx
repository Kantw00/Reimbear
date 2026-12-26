import { returnPath } from '@reimbear/core'
import { matchPath, Navigate, Outlet, useLocation } from 'react-router'
import { CompanyProvider } from '../api/company.tsx'
import { SessionProvider, useSession } from '../api/session.tsx'
import { CompanyLook } from '../theme/CompanyLook.tsx'
import { PATHS } from './paths.ts'

const SECOND_FACTOR = { 'second-factor': PATHS.secondFactor, 'second-factor-setup': PATHS.secondFactorSetup }

/**
 * They work signed in or not, and halfway through a sign-in: a link of an email opens them, and what it holds would be
 * lost on the way to another page.
 */
const FOR_EVERYONE = [PATHS.verifyEmail, PATHS.invitation, PATHS.forgotPassword, PATHS.resetPassword]
/** The steps that come before sign-in is complete. Each has its moment, and leads elsewhere outside it. */
const STEPS = [PATHS.setup, PATHS.secondFactor, PATHS.secondFactorSetup]

/** The address of a page before sign-in, which remembers the page to go to afterwards. */
function withReturn(path: string, returnTo: string | null): string {
  return returnTo === null ? path : `${path}?${new URLSearchParams({ return_to: returnTo })}`
}

/**
 * The address of the sign-in page for someone who is signed in, and has to sign in in another way to open a company.
 * Without `again`, the guard would send them back at once.
 */
export function signInAgain(returnTo: string): string {
  return `${PATHS.signIn}?${new URLSearchParams({ again: '1', return_to: returnTo })}`
}

/**
 * The address of the second factor after a sign-in with a recovery code. The person is signed in, and is asked there to
 * set up the second factor again. The address says so: a reload or a return to the tab changes nothing.
 */
export function afterRecovery(returnTo: string | null): string {
  return `${PATHS.secondFactor}?${new URLSearchParams({ recovered: '1', ...(returnTo && { return_to: returnTo }) })}`
}

type Visitor = Pick<ReturnType<typeof useSession>, 'status' | 'next' | 'setupNeeded'>

/** Where someone has to be instead of the address they are at, or null when they may stay. */
function redirectOf({ status, next, setupNeeded }: Visitor, pathname: string, search: string): string | null {
  // As the router compares them: a slash at the end or a capital changes nothing.
  const isAt = (paths: readonly string[]) => paths.some((path) => matchPath(path, pathname) !== null)
  const query = new URLSearchParams(search)
  const returnTo = query.get('return_to')

  if (setupNeeded) return isAt([PATHS.setup]) ? null : PATHS.setup
  if (isAt(FOR_EVERYONE)) return null
  if (next !== null) return isAt([SECOND_FACTOR[next]]) ? null : withReturn(SECOND_FACTOR[next], returnTo)
  if (status === 'signed-out') {
    if (isAt([PATHS.signIn])) return null
    return withReturn(PATHS.signIn, isAt(STEPS) ? returnTo : pathname + search)
  }
  // The refusal of an identity provider is said there, also to someone who was signed in when they left for it.
  if (isAt([PATHS.signIn]) && (query.has('again') || query.has('sso_error'))) return null
  if (isAt([PATHS.secondFactor]) && query.has('recovered')) return null
  return isAt([PATHS.signIn, ...STEPS]) ? returnPath(returnTo) : null
}

function Guard() {
  const session = useSession()
  const { pathname, search } = useLocation()
  // Nothing is shown for the instant that the answer takes: a page that is taken away again would be worse.
  if (session.status === 'loading') return null
  const redirect = redirectOf(session, pathname, search)
  return redirect === null ? <Outlet /> : <Navigate to={redirect} replace />
}

/** The pages that depend on who is signed in, with what they need to know of the session and of its companies. */
export function Guarded() {
  return (
    <SessionProvider>
      <CompanyProvider>
        <CompanyLook />
        <Guard />
      </CompanyProvider>
    </SessionProvider>
  )
}
