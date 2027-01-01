import type { Theme } from '@reimbear/theme'
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { readPreference, writePreference } from '../preferences.ts'
import { type LookImages, loadImage, loadLook, REIMBEAR_LOOK, releaseLook, type WelcomeImage } from './publishedLook.ts'
import { applyTheme, paintScreen } from './themeStyleSheet.ts'

export const THEME_CHOICES = ['light', 'dark', 'system'] as const

/** What a person asks for: always light, always dark, or the mode of their device. */
export type ThemeChoice = (typeof THEME_CHOICES)[number]

type ThemeState = {
  /** The colours and the name of the company, or those of Reimbear. */
  theme: Theme
  /** The images of the company. A page shows the logo with `Logo`, which knows what to do without one. */
  images: LookImages
  /** The image of its sign-in page, null without one, and undefined while it is on its way. */
  welcomeImage: string | null | undefined
  /** What the company says on its sign-in page. */
  welcome: string | null
  /** Whether the bear is shown. A company can hide it. */
  showBear: boolean
  choice: ThemeChoice
  /** The mode on screen, once the choice and the device are taken into account. */
  mode: 'light' | 'dark'
  /** Applies a choice and remembers it on this device. */
  choose: (choice: ThemeChoice) => void
  /**
   * Gives the page the published look of a company, or with `null` that of the only company of the installation. Only
   * `CompanyLook` chooses the company.
   */
  showLook: (company: string | null) => Promise<void>
  /** Brings the look on screen again, after it may have changed. It stays that of the company chosen by then. */
  refreshLook: () => Promise<void>
}

const PREFERENCE = 'reimbear.theme'
const SYSTEM_DARK = '(prefers-color-scheme: dark)'

const ThemeContext = createContext<ThemeState | undefined>(undefined)

function rememberedChoice(): ThemeChoice {
  const remembered = readPreference(PREFERENCE)
  return remembered === 'dark' || remembered === 'system' ? remembered : 'light'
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
 * Knows whose look is on screen, and brings another one. A company never stands under the look of another: that goes at
 * once, and Reimbear takes its place until the new one is there. The same company keeps what it has meanwhile.
 */
function useLook() {
  const [look, setLook] = useState(REIMBEAR_LOOK)
  const shown = useRef({ look: REIMBEAR_LOOK, company: null as string | null })
  const lastTurn = useRef(0)

  const showLook = useCallback(async (company: string | null) => {
    lastTurn.current += 1
    const turn = lastTurn.current
    const before = shown.current
    // The look that the server gives without a name is that of the only company, so it is also right for this one.
    const isTheirs = before.company === company || before.company === null
    const kept = isTheirs ? before.look : REIMBEAR_LOOK
    shown.current = { look: kept, company }
    setLook(kept)
    const loaded = await loadLook(company, kept)
    if (turn !== lastTurn.current) {
      if (loaded && loaded !== kept) releaseLook(loaded)
      return
    }
    if (!loaded) return
    shown.current = { look: loaded, company }
    setLook(loaded)
  }, [])
  const refreshLook = useCallback(() => showLook(shown.current.company), [showLook])

  // Once another look has taken its place on the page.
  useEffect(() => () => releaseLook(look), [look])
  return { look, showLook, refreshLook }
}

/** The address of the welcome image, null without one, and undefined while it is on its way. */
function useWelcomeImage(image: WelcomeImage | null): string | null | undefined {
  const [held, setHeld] = useState<{ image: WelcomeImage; address: string | null } | null>(null)
  useEffect(() => {
    if (image === null) return
    let isGone = false
    let loaded: string | null = null
    void loadImage(image.company, image.id).then((address) => {
      if (isGone) {
        if (address !== null) URL.revokeObjectURL(address)
        return
      }
      loaded = address
      setHeld({ image, address })
    })
    return () => {
      isGone = true
      if (loaded !== null) URL.revokeObjectURL(loaded)
    }
  }, [image])
  if (image === null) return null
  return held?.image === image ? held.address : undefined
}

/**
 * Applies the look of Reimbear to the page, or that of a company once `showLook` has brought it. The page is light,
 * whatever the device says, until the person chooses dark or the mode of their device. The choice is always on the root
 * element as `data-theme`, where the theme's CSS reads it.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const { look, showLook, refreshLook } = useLook()
  const { theme, images, welcome, showBear } = look
  const welcomeImage = useWelcomeImage(look.welcomeImage)
  const [choice, setChoice] = useState(rememberedChoice)
  const systemDark = useSyncExternalStore(subscribeToSystem, systemIsDark)

  // Before the first paint, so that the page never shows without its colours or in the wrong mode.
  useLayoutEffect(() => applyTheme(theme), [theme])
  useLayoutEffect(() => document.documentElement.setAttribute('data-theme', choice), [choice])

  const choose = useCallback((next: ThemeChoice) => {
    writePreference(PREFERENCE, next)
    setChoice(next)
  }, [])

  const mode = choice === 'system' ? (systemDark ? 'dark' : 'light') : choice
  useLayoutEffect(() => paintScreen(theme.colors[mode].background), [theme, mode])
  const state = useMemo(
    () => ({ theme, images, welcomeImage, welcome, showBear, choice, mode, choose, showLook, refreshLook }),
    [theme, images, welcomeImage, welcome, showBear, choice, mode, choose, showLook, refreshLook],
  )
  return <ThemeContext value={state}>{children}</ThemeContext>
}

export function useTheme(): ThemeState {
  const state = useContext(ThemeContext)
  if (state === undefined) throw new Error('useTheme needs a ThemeProvider above it')
  return state
}

/** Whether to draw the bear. A component that stands on its own, without a theme above it, draws it. */
export function useShowBear(): boolean {
  return useContext(ThemeContext)?.showBear ?? true
}
