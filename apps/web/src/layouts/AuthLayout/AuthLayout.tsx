import { reimbearTheme } from '@reimbear/theme'
import { type ReactNode, useEffect, useState } from 'react'
import { Stamp } from '../../components/Stamp/Stamp.tsx'
import { useTranslation } from '../../i18n/index.ts'
import { LanguageSwitch } from '../../i18n/LanguageSwitch.tsx'
import { PrintedBear } from '../../illustrations/index.ts'
import { Logo } from '../../theme/Logo.tsx'
import { useTheme } from '../../theme/ThemeProvider.tsx'
import { ThemeSwitch } from '../../theme/ThemeSwitch.tsx'
import { MAIN_ID, SkipLink } from '../SkipLink/SkipLink.tsx'
import styles from './AuthLayout.module.css'

// The bear prints when the app opens, once per launch. A second screen of the same launch shows it already out.
let printed = false

type AuthLayoutProps = {
  /** The title of the screen, as in "Sign in". */
  title: string
  /** One or two sentences under the title. */
  intro?: ReactNode
  /** Something went well, such as a sign-in: a stamp lands beside the bear. Say it in words on the screen too. */
  stamped?: boolean | undefined
  /** Something small at the foot of the screen, beside the switches. */
  foot?: ReactNode
  /** The form. */
  children: ReactNode
}

/**
 * The layout of the screens before the app: setup, sign-in and the second factor. A brand panel shows the bear, which
 * comes out like a receipt when the app opens; a form panel holds the logo, the form, and the language and appearance
 * switches. On a narrow screen the brand panel is a band above the form. The bear is only a picture: the screen makes
 * sense without it. A company can put an image of its own in its place, or hide it, and then the form stands alone. It
 * also welcomes its people, in its own words or by its name.
 */
export function AuthLayout({ title, intro, stamped = false, foot, children }: AuthLayoutProps) {
  const { t } = useTranslation()
  const { theme, welcomeImage, welcome, showBear, mode } = useTheme()
  const hasPicture = welcomeImage !== null || showBear
  const greeting =
    welcome ?? (theme.name === reimbearTheme.name ? null : t('configure.look.welcomeTo', { name: theme.name }))
  const [printing] = useState(() => !printed)
  // A stamp that comes while the bear is still printing waits until the bear is out.
  const [out, setOut] = useState(!printing)
  useEffect(() => {
    printed = true
  }, [])

  return (
    <div className={styles.layout} data-alone={!hasPicture || undefined}>
      <SkipLink />
      {hasPicture && (
        <div className={styles.brand} aria-hidden="true" data-brand-panel>
          {welcomeImage === null ? (
            // The bear is honey on bark in dark mode: the bark bear never stands on a dark colour.
            <PrintedBear tone={mode === 'dark' ? 'bark' : 'honey'} printing={printing} onPrinted={() => setOut(true)}>
              {stamped && out && <Stamp className={styles.stamp} />}
            </PrintedBear>
          ) : welcomeImage === undefined ? (
            // The place of the image, which is on its way: the bear would only appear to leave again.
            <div className={styles.picture} />
          ) : (
            <img className={styles.picture} src={welcomeImage} alt="" />
          )}
        </div>
      )}
      <div className={styles.panel}>
        <header className={styles.header}>
          <Logo className={styles.logo} />
        </header>
        <main id={MAIN_ID} tabIndex={-1} className={styles.main}>
          {greeting !== null && <p className={styles.greeting}>{greeting}</p>}
          <div className={styles.intro}>
            <h1>{title}</h1>
            {intro && <p>{intro}</p>}
          </div>
          {children}
        </main>
        <footer className={styles.footer}>
          <LanguageSwitch />
          <ThemeSwitch compact />
          {foot}
        </footer>
      </div>
    </div>
  )
}
