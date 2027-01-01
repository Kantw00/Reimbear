import type { ColorTokens } from '@reimbear/theme'
import { type CSSProperties, useMemo } from 'react'
import { useTheme } from './ThemeProvider.tsx'

/** The light colours of the theme as the properties that components read. */
export function lightVariables(colours: ColorTokens): CSSProperties {
  const names = Object.entries(colours).map(([token, colour]) => [
    `--rb-${token.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`,
    colour,
  ])
  return { ...Object.fromEntries(names), colorScheme: 'light' }
}

/** What an element that is drawn as paper takes as its style: paper stays paper when the screen is dark. */
export function usePaper(): CSSProperties {
  const { theme } = useTheme()
  return useMemo(() => lightVariables(theme.colors.light), [theme])
}
