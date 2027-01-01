import type { ReactNode } from 'react'
import { useTheme } from '../../../theme/ThemeProvider.tsx'
import { themeVariables } from '../../../theme/themeVariables.ts'
import styles from './PolicyPaper.module.css'

/** A whole page of paper with a torn lower edge, on a quiet ground. Paper stays paper when the screen is dark. */
export function PolicyPaper({ children }: { children: ReactNode }) {
  const { theme } = useTheme()
  return (
    <div className={styles.stage}>
      <div className={styles.shadow}>
        <div className={styles.sheet} style={themeVariables('light', theme.colors.light)}>
          {children}
        </div>
      </div>
    </div>
  )
}
