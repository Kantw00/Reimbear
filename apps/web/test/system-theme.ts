import { vi } from 'vitest'

/**
 * Gives the test page a system colour scheme, which the test environment does not have. Returns a function that
 * changes it, as when a person switches their device to dark.
 */
export function stubSystemTheme(initial: 'light' | 'dark'): (scheme: 'light' | 'dark') => void {
  let dark = initial === 'dark'
  const listeners = new Set<() => void>()
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    get matches() {
      return query === '(prefers-color-scheme: dark)' && dark
    },
    addEventListener: (_type: 'change', listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: 'change', listener: () => void) => listeners.delete(listener),
  }))
  return (scheme) => {
    dark = scheme === 'dark'
    for (const listener of listeners) listener()
  }
}
