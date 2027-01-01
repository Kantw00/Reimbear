import { vi } from 'vitest'

const MIN_WIDTH = /^\(min-width: ([\d.]+)rem\)$/

/**
 * Gives the test page a system colour scheme, which the test environment does not have. Returns a function that
 * changes it, as when a person switches their device to dark. A question about the width of the screen is answered
 * from `window.innerWidth`, which a test can set before it renders. The first pointer is a mouse, or else a `finger`.
 */
export function stubSystemTheme(
  initial: 'light' | 'dark',
  pointer: 'mouse' | 'finger' = 'mouse',
): (scheme: 'light' | 'dark') => void {
  let dark = initial === 'dark'
  const listeners = new Set<() => void>()
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    get matches() {
      const [, minWidth] = MIN_WIDTH.exec(query) ?? []
      if (minWidth !== undefined) return window.innerWidth >= Number(minWidth) * 16
      if (query === '(pointer: coarse)') return pointer === 'finger'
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
