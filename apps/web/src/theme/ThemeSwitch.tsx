import { useId } from 'react'
import { classNames } from '../components/classNames.ts'
import { useTranslation } from '../i18n/index.ts'
import { DarkIcon, LightIcon, SystemIcon } from '../icons/index.ts'
import { THEME_CHOICES, useTheme } from './ThemeProvider.tsx'
import styles from './ThemeSwitch.module.css'

const ICONS = { system: SystemIcon, light: LightIcon, dark: DarkIcon }

/** The choice between the mode of the system, light and dark. It applies at once and is remembered on the device. */
export function ThemeSwitch({ className }: { className?: string | undefined }) {
  const { t } = useTranslation()
  const { choice, choose } = useTheme()
  const name = useId()
  return (
    <div role="radiogroup" aria-label={t('theme.label')} className={classNames(styles.switch, className)}>
      {THEME_CHOICES.map((option) => {
        const Icon = ICONS[option]
        return (
          <label key={option} className={styles.option}>
            <input
              type="radio"
              className={styles.input}
              name={name}
              value={option}
              checked={choice === option}
              onChange={() => choose(option)}
            />
            <Icon />
            {t(`theme.${option}`)}
          </label>
        )
      })}
    </div>
  )
}
