import { useLayoutEffect, useState } from 'react'
import { matchPath, useLocation } from 'react-router'
import { useCompany } from '../api/company.tsx'
import { useSession } from '../api/session.tsx'
import { PATHS } from '../app/paths.ts'
import { useTheme } from './ThemeProvider.tsx'

/** The company that the link of an invitation names, for as long as the page of the invitation is open. */
function useInvitingCompany(): string | null {
  const { pathname, hash } = useLocation()
  const [kept, setKept] = useState<string | null>(null)
  // The page can take the end of the address away, since it also holds the token.
  const named = new URLSearchParams(hash.slice(1)).get('company')
  const inviting = matchPath(PATHS.invitation, pathname) === null ? null : (named ?? kept)
  if (inviting !== kept) setKept(inviting)
  return inviting
}

/**
 * The company whose look the page should have. Null leaves it to the server, which knows whether there is only one. That
 * is also the answer until the list of companies is there: the company that the tab remembers may be one that the person
 * has left, or that of whoever had the session before.
 */
function useLookCompany(): string | null {
  const { status } = useSession()
  const { current } = useCompany()
  const inviting = useInvitingCompany()
  return inviting ?? (status === 'signed-in' ? (current?.id ?? null) : null)
}

/** Gives the page the look of the company that the person works in, or that they are about to enter. Shows nothing. */
export function CompanyLook() {
  const { showLook } = useTheme()
  const company = useLookCompany()
  // Before the paint, so that the page of a company never appears under the look of another.
  useLayoutEffect(() => void showLook(company), [company, showLook])
  return null
}
