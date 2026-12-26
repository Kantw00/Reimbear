import type { ColorTokens } from '@reimbear/theme'
import type { CSSProperties } from 'react'

/** The colours of a theme as the properties that components read, for a part of a page with colours of its own. */
export function themeVariables(scheme: 'light' | 'dark', colors: ColorTokens): CSSProperties {
  const names = Object.entries(colors).map(([token, color]) => [
    `--rb-${token.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`,
    color,
  ])
  return { ...Object.fromEntries(names), colorScheme: scheme }
}
