import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'

/** The skip link of the page changes the fragment too, so only one that holds a token counts. */
function secretsIn(hash: string): string {
  const fragment = hash.slice(1)
  return new URLSearchParams(fragment).has('token') ? fragment : ''
}

/**
 * What the link of an email holds after its `#`, such as `token=…`, or an empty text. The browser does not send that part
 * to any server. It leaves the address bar at once, so that nobody copies it with the address or reads it there.
 */
export function useLinkFragment(): string {
  const { pathname, search, hash } = useLocation()
  const navigate = useNavigate()
  const arrived = secretsIn(hash)
  const [held, setHeld] = useState(arrived)
  // A second link can be opened in a tab that is on the page already.
  if (arrived !== '' && arrived !== held) setHeld(arrived)
  useEffect(() => {
    if (arrived !== '') void navigate(pathname + search, { replace: true })
  }, [arrived, pathname, search, navigate])
  return held
}
