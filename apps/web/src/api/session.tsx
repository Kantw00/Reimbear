import type { paths } from '@reimbear/api-types'
import {
  createContext,
  Fragment,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Unreachable } from '../pages/Unreachable.tsx'
import { api, onRefusal, setUserId } from './client.ts'
import { codeOf } from './errors.ts'
import { useAccountLanguage } from './useAccountLanguage.ts'

type Answer = paths['/api/session']['get']['responses'][200]['content']['application/json']

type Session = {
  /** `pending`: the password was right, and the session still owes what `next` says. */
  status: 'loading' | 'signed-out' | 'pending' | 'signed-in'
  user: Answer['user'] | null
  next: Answer['next']
  /** The only company that the session opens, when it comes from an identity provider. */
  ssoCompanyId: string | null
  /** Whether the first company is still to be made. */
  setupNeeded: boolean
}

type SessionState = Session & {
  /** Asks the server again who is signed in. Call it after each step that changes that. */
  refresh: () => Promise<void>
}

/** The tabs of the browser share one session. Each says here what it found when that changed. */
const CHANNEL = 'reimbear.session'

/** What a request is answered when the session is over, or is that of someone else by now. */
const ENDED = ['UNAUTHENTICATED', 'SESSION_CHANGED']

const NOBODY = { user: null, next: null, ssoCompanyId: null, setupNeeded: false }

const SessionContext = createContext<SessionState | undefined>(undefined)

/** What the server says of this browser, or null when it cannot say. */
async function loadSession(): Promise<Session | null> {
  const [setup, session] = await Promise.all([api.GET('/api/setup'), api.GET('/api/session')])
  if (!setup.data) return null
  const { setupNeeded } = setup.data
  if (session.data) {
    const { user, next, ssoCompanyId } = session.data
    return { status: next === null ? 'signed-in' : 'pending', user, next, ssoCompanyId, setupNeeded }
  }
  return codeOf(session.error) === 'UNAUTHENTICATED' ? { ...NOBODY, status: 'signed-out', setupNeeded } : null
}

/** Who has the session and how far it is, to compare two answers. A changed name or language is the same session. */
function markOf(session: Session | null): string {
  return JSON.stringify(
    session && [session.status, session.user?.id, session.next, session.ssoCompanyId, session.setupNeeded],
  )
}

/**
 * Whether all that changed is that the person finished setting up their second factor. The server completes the session
 * in the answer that brings the recovery codes, which are shown only once.
 */
function onlyFinishedSetup(before: Session | null, loaded: Session): boolean {
  return before?.next === 'second-factor-setup' && loaded.status === 'signed-in' && before.user?.id === loaded.user?.id
}

/**
 * Knows who is signed in. The browser cannot read the cookie of the session, so the server is asked. While it cannot be
 * reached, that is said in place of the page.
 *
 * Another tab can end the session or give it to someone else. The server then refuses the requests of this tab, which
 * name the person that it was loaded for, and is asked again who has the session. It also is when another tab says so,
 * and when the person comes back to this one.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>({ ...NOBODY, status: 'loading' })
  /** How many times the session went from one person straight to another. */
  const [handovers, setHandovers] = useState(0)
  const known = useRef<Session | null>(null)
  const channel = useRef<BroadcastChannel | null>(null)
  const lastTurn = useRef(0)
  const refreshing = useRef<Promise<void> | null>(null)
  const checking = useRef<Promise<void> | null>(null)

  const accept = useCallback((loaded: Session | null) => {
    const before = known.current
    known.current = loaded
    // Without an answer, the tab still is that of the same person. Before the pages hear of it: what they ask is for
    // them.
    if (loaded) setUserId(loaded.user?.id ?? null)
    if (before?.user && loaded?.user && before.user.id !== loaded.user.id) setHandovers((count) => count + 1)
    setSession(loaded)
    if (loaded && markOf(loaded) !== markOf(before)) channel.current?.postMessage(markOf(loaded))
  }, [])

  const refresh = useCallback(() => {
    lastTurn.current += 1
    const turn = lastTurn.current
    refreshing.current = loadSession().then((loaded) => {
      // An answer that comes after a later question is out of date.
      if (turn === lastTurn.current) accept(loaded)
    })
    return refreshing.current
  }, [accept])

  /**
   * Asks without the person knowing: nothing on the page moves unless the session is another one. The page that sets up
   * the second factor calls `refresh` itself once the recovery codes are saved. Until then it is left alone.
   */
  const check = useCallback(() => {
    checking.current ??= (async () => {
      await refreshing.current
      const turn = lastTurn.current
      const loaded = await loadSession()
      // Without an answer, the page stays: the network is often not back yet when a computer wakes up.
      if (!loaded || turn !== lastTurn.current || markOf(loaded) === markOf(known.current)) return
      if (!onlyFinishedSetup(known.current, loaded)) accept(loaded)
    })().finally(() => {
      checking.current = null
    })
    return checking.current
  }, [accept])

  useEffect(() => {
    const tabs = new BroadcastChannel(CHANNEL)
    channel.current = tabs
    tabs.onmessage = async ({ data }) => {
      // What is being asked now may have been asked before the change.
      await refreshing.current
      await checking.current
      if (channel.current === tabs && data !== markOf(known.current)) await check()
    }
    const onReturn = () => {
      if (document.visibilityState === 'visible') void check()
    }
    window.addEventListener('focus', onReturn)
    document.addEventListener('visibilitychange', onReturn)
    void refresh()
    return () => {
      // An answer that is still on its way is for nobody.
      lastTurn.current += 1
      channel.current = null
      setUserId(null)
      tabs.close()
      window.removeEventListener('focus', onReturn)
      document.removeEventListener('visibilitychange', onReturn)
    }
  }, [refresh, check])

  // A session can end, or become someone else's, while the app is open. The first request that is refused for it tells.
  const hasSession = session?.status === 'pending' || session?.status === 'signed-in'
  useEffect(() => {
    if (!hasSession) return
    return onRefusal(({ code, path }) => {
      if (ENDED.includes(code) && path !== '/api/session') void refresh()
    })
  }, [hasSession, refresh])

  useAccountLanguage(session?.status === 'signed-in' ? session.user : null, (locale) =>
    setSession((now) => now && { ...now, user: now.user && { ...now.user, locale } }),
  )

  const state = useMemo(() => session && { ...session, refresh }, [session, refresh])
  if (state === null) return <Unreachable onRetry={refresh} />
  return (
    <SessionContext value={state}>
      {/* The pages of one person, and what they hold, are never those of the next. */}
      <Fragment key={handovers}>{children}</Fragment>
    </SessionContext>
  )
}

export function useSession(): SessionState {
  const state = useContext(SessionContext)
  if (state === undefined) throw new Error('useSession needs a SessionProvider above it')
  return state
}
