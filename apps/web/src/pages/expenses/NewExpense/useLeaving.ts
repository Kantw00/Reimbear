import { useEffect, useRef, useState } from 'react'
import { useBlocker } from 'react-router'
import type { Draft } from './useDraft.ts'

type LeavingOptions = {
  /** The address of this expense, which it takes while the page goes on. */
  path: string
  draft: Pick<Draft, 'isDirty' | 'save'>
  /** Whether something else is on this page only. */
  holdsMore: boolean
}

/** How long a save can take before the person who leaves is told what the page waits for. */
const PATIENCE = 1500

/** Whether something has been going on for longer than anybody waits without a word. */
export function useIsSlow(isGoingOn: boolean): boolean {
  const [isSlow, setSlow] = useState(false)
  useEffect(() => {
    if (!isGoingOn) return
    const timer = setTimeout(() => setSlow(true), PATIENCE)
    return () => {
      clearTimeout(timer)
      setSlow(false)
    }
  }, [isGoingOn])
  return isSlow
}

/**
 * Holds a page on which something is not saved. Another page of the app waits until what can be saved is; when
 * something stays behind, the person is asked. A page that is closed is held by the browser, which asks in its own
 * words.
 */
export function useLeaving({ path, draft: { isDirty, save }, holdsMore }: LeavingOptions) {
  const holds = isDirty() || holdsMore
  const isReleased = useRef(false)
  const blocker = useBlocker(
    ({ nextLocation }) => !isReleased.current && nextLocation.pathname !== path && (isDirty() || holdsMore),
  )
  const isWaiting = blocker.state === 'blocked'
  /** What can be saved was, or was refused. */
  const [isSettled, setSettled] = useState(false)

  useEffect(() => {
    if (!isWaiting) return
    let isCurrent = true
    const settle = async () => {
      if (isDirty()) await save()
      if (isCurrent) setSettled(true)
    }
    void settle()
    return () => {
      isCurrent = false
      setSettled(false)
    }
  }, [isWaiting, isDirty, save])

  // Also when a receipt arrives while the person is being asked.
  useEffect(() => {
    if (blocker.state === 'blocked' && isSettled && !holds) blocker.proceed()
  }, [blocker, isSettled, holds])

  const isSlow = useIsSlow(isWaiting && !isSettled)

  const latest = useRef(holdsMore)
  useEffect(() => {
    latest.current = holdsMore
  })
  useEffect(() => {
    const hold = (event: BeforeUnloadEvent) => {
      if (isDirty() || latest.current) event.preventDefault()
    }
    window.addEventListener('beforeunload', hold)
    return () => window.removeEventListener('beforeunload', hold)
  }, [isDirty])

  return {
    /** Another page was asked for, and waits. */
    isWaiting: blocker.state !== 'unblocked',
    /** The person has to say whether to leave without what is not saved. */
    isAsked: isWaiting && isSettled && holds,
    /** What is typed is still on its way to the server, and takes its time. */
    isSlow,
    stay: () => blocker.reset?.(),
    go: () => blocker.proceed?.(),
    /** Nothing on the page is worth holding any more. */
    release: () => {
      isReleased.current = true
    },
  }
}
