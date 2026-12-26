import { reimbearTheme, type Theme } from '@reimbear/theme'
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react'
import { readPreference, writePreference } from '../preferences.ts'
import { applyTheme } from './themeStyleSheet.ts'

export const THEME_CHOICES = ['system', 'light', 'dark'] as const

/** What a person asks for: the mode of their system, or always light, or always dark. */
export type ThemeChoice = (typeof THEME_CHOICES)[number]

type ThemeState = {
  theme: Theme
  choice: ThemeChoice
  /** The mode on screen, once the choice and the system are taken into account. */
  mode: 'light' | 'dark'
  /** Applies a choice and remembers it on this device. */
  choose: (choice: ThemeChoice) => void
}

const PREFERENCE = 'reimbear.theme'
const SYSTEM_DARK = '(prefers-color-scheme: dark)'

const ThemeContext = createContext<ThemeState | undefined>(undefined)

function rememberedChoice(): ThemeChoice {
  const remembered = readPreference(PREFERENCE)
  return remembered === 'light' || remembered === 'dark' ? remembered : 'system'
}

function subscribeToSystem(onChange: () => void): () => void {
  const query = window.matchMedia(SYSTEM_DARK)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

function systemIsDark(): boolean {
  return window.matchMedia(SYSTEM_DARK).matches
}

/**
 * Applies a theme to the page. Light or dark follows the system until the person chooses one: their choice is put on
 * the root element as `data-theme`, where the theme's CSS reads it.
 */
export function ThemeProvider({ theme = reimbearTheme, children }: { theme?: Theme; children: ReactNode }) {
  const [choice, setChoice] = useState(rememberedChoice)
  const systemDark = useSyncExternalStore(subscribeToSystem, systemIsDark)

  // Before the first paint, so that the page never shows without its colours or in the wrong mode.
  useLayoutEffect(() => applyTheme(theme), [theme])
  useLayoutEffect(() => {
    if (choice === 'system') document.documentElement.removeAttribute('data-theme')
    else document.documentElement.setAttribute('data-theme', choice)
  }, [choice])

  const choose = useCallback((next: ThemeChoice) => {
    writePreference(PREFERENCE, next === 'system' ? null : next)
    setChoice(next)
  }, [])

  const mode = choice === 'system' ? (systemDark ? 'dark' : 'light') : choice
  const state = useMemo(() => ({ theme, choice, mode, choose }), [theme, choice, mode, choose])
  return <ThemeContext value={state}>{children}</ThemeContext>
}

export function useTheme(): ThemeState {
  const state = useContext(ThemeContext)
  if (state === undefined) throw new Error('useTheme needs a ThemeProvider above it')
  return state
}
