import { useEffect } from 'react'

/** Lets the browser ask, in its own words, before a page is closed that holds something not saved. */
export function useAskBeforeClosing(holds: boolean): void {
  useEffect(() => {
    if (!holds) return
    const ask = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [holds])
}
