import { useCallback, useSyncExternalStore } from 'react'

function useMinWidth(width: string): boolean {
  const query = `(min-width: ${width})`
  const subscribe = useCallback(
    (onChange: () => void) => {
      const media = window.matchMedia(query)
      media.addEventListener('change', onChange)
      return () => media.removeEventListener('change', onChange)
    },
    [query],
  )
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches)
}

/** From 720 px the shell shows its navigation beside the page; under it, the navigation waits in a drawer. */
export function useIsWide(): boolean {
  return useMinWidth('45rem')
}

/**
 * From 1024 px the banner has room for the language and appearance switches beside the company and the account.
 * Under it they stand below the navigation, so that the company keeps its width.
 */
export function useBannerHasRoom(): boolean {
  return useMinWidth('64rem')
}
