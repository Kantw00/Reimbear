import { useMedia } from '../../components/useMedia.ts'

/** Whether the screen is at least so wide. */
export function useMinWidth(width: string): boolean {
  return useMedia(`(min-width: ${width})`)
}

/** From 720 px the shell shows its navigation beside the page; under it, the navigation waits in a drawer. */
export function useIsWide(): boolean {
  return useMedia('(min-width: 45rem)')
}

/**
 * From 1024 px the banner has room for the language and appearance switches beside the company and the account.
 * Under it they stand below the navigation, so that the company keeps its width.
 */
export function useBannerHasRoom(): boolean {
  return useMedia('(min-width: 64rem)')
}
