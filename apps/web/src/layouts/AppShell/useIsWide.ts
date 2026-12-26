import { useSyncExternalStore } from 'react'

/** From 720 px the shell shows its navigation and its switches; under it, they wait in a drawer. */
const WIDE = '(min-width: 45rem)'

function subscribe(onChange: () => void): () => void {
  const query = window.matchMedia(WIDE)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

export function useIsWide(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(WIDE).matches)
}
