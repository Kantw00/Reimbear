import { formatAmount } from '@reimbear/core'
import type { Theme } from '@reimbear/theme'
import { type ReactNode, useId, useMemo, useState } from 'react'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { LogoOf } from '../../../theme/Logo.tsx'
import { themeVariables } from '../../../theme/themeVariables.ts'
import styles from './Preview.module.css'

const MODES = ['light', 'dark'] as const

type PreviewProps = {
  theme: Theme
  /** The addresses of the images, or null. */
  logo: { light: string | null; dark: string | null }
  welcomeImage: string | null
  /** What the sign-in page says above its form. */
  greeting: string
}

/** What the look gives on the sign-in page and on the first page after it, with sample content. */
export function Preview({ theme, logo, welcomeImage, greeting }: PreviewProps) {
  const { t } = useTranslation()
  const id = useId()
  const [mode, setMode] = useState<(typeof MODES)[number]>('light')
  const variables = useMemo(() => themeVariables(mode, theme.colors[mode]), [mode, theme.colors])
  return (
    <section className={styles.preview} aria-labelledby={id}>
      <div className={styles.head}>
        <h2 id={id}>{t('configure.look.preview')}</h2>
        <div className={styles.modes}>
          {MODES.map((one) => (
            <button key={one} type="button" aria-pressed={mode === one} onClick={() => setMode(one)}>
              {t(`theme.${one}`)}
            </button>
          ))}
        </div>
      </div>
      {/* A picture of other pages: nothing in it can be used. */}
      <div inert className={styles.scene} style={variables}>
        <Sample title={t('configure.look.sample.signInPage')}>
          <div className={styles.signIn}>
            {welcomeImage && <img className={styles.welcomeImage} src={welcomeImage} alt="" />}
            <LogoOf name={theme.name} address={logo[mode]} mode={mode} className={styles.logo} />
            <strong>{greeting}</strong>
            <span className={styles.input}>luc.morel@acme.example</span>
            <span className={styles.button}>{t('configure.look.sample.signIn')}</span>
            <span className={styles.link}>{t('configure.look.sample.forgotten')}</span>
          </div>
        </Sample>
        <Sample title={t('configure.look.sample.app')}>
          <FirstPage />
        </Sample>
      </div>
    </section>
  )
}

function Sample({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className={styles.sample}>
      <p>{title}</p>
      {children}
    </div>
  )
}

const LINES = [
  { name: 'Gasthaus Krone', amount: 4850, act: 'expenses.home.actions.finish' },
  { name: 'Taxi Morgenrot', amount: 2350, act: 'expenses.home.actions.send' },
] as const

function FirstPage() {
  const { t } = useTranslation()
  const locale = useLocale()
  return (
    <div className={styles.app}>
      <strong>{t('shell.pages.home')}</strong>
      <div className={styles.lines}>
        {LINES.map(({ name, amount, act }) => (
          <p key={name}>
            <span>{name}</span>
            <strong>{formatAmount(amount, 'CHF', locale)}</strong>
            <span className={styles.link}>{t(act)}</span>
          </p>
        ))}
      </div>
      <span className={styles.button}>{t('expenses.home.add')}</span>
    </div>
  )
}
