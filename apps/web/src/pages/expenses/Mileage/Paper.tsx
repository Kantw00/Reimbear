import type { ColorTokens } from '@reimbear/theme'
import { type CSSProperties, type ReactNode, useMemo } from 'react'
import { useTheme } from '../../../theme/ThemeProvider.tsx'
import styles from './Paper.module.css'

/** The light colours of the theme as the properties that components read. */
export function lightVariables(colours: ColorTokens): CSSProperties {
  const names = Object.entries(colours).map(([token, colour]) => [
    `--rb-${token.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`,
    colour,
  ])
  return { ...Object.fromEntries(names), colorScheme: 'light' }
}

/** A strip of paper with a torn lower edge, on a quiet ground. Paper stays paper when the screen is dark. */
export function Paper({ children }: { children: ReactNode }) {
  const { theme } = useTheme()
  const light = useMemo(() => lightVariables(theme.colors.light), [theme])
  return (
    <div className={styles.stage}>
      <div className={styles.shadow}>
        <div className={styles.paper} style={light}>
          {children}
        </div>
      </div>
    </div>
  )
}
