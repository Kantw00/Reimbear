import { useId } from 'react'
import { classNames } from '../components/classNames.ts'
import { VisuallyHidden } from '../components/VisuallyHidden/VisuallyHidden.tsx'
import { useTranslation } from '../i18n/index.ts'
import { DarkIcon, LightIcon, SystemIcon } from '../icons/index.ts'
import { THEME_CHOICES, useTheme } from './ThemeProvider.tsx'
import styles from './ThemeSwitch.module.css'

const ICONS = { system: SystemIcon, light: LightIcon, dark: DarkIcon }

type ThemeSwitchProps = {
  /** Shows the icons alone, where room is short. The words stay for screen readers and show when pointed at. */
  compact?: boolean
  className?: string | undefined
}

/** The choice between the mode of the system, light and dark. It applies at once and is remembered on the device. */
export function ThemeSwitch({ compact = false, className }: ThemeSwitchProps) {
  const { t } = useTranslation()
  const { choice, choose } = useTheme()
  const name = useId()
  return (
    <div
      role="radiogroup"
      aria-label={t('theme.label')}
      className={classNames(styles.switch, compact && styles.compact, className)}
    >
      {THEME_CHOICES.map((option) => {
        const Icon = ICONS[option]
        return (
          <label key={option} className={styles.option} title={compact ? t(`theme.${option}`) : undefined}>
            <input
              type="radio"
              className={styles.input}
              name={name}
              value={option}
              checked={choice === option}
              onChange={() => choose(option)}
            />
            <Icon />
            {compact ? <VisuallyHidden>{t(`theme.${option}`)}</VisuallyHidden> : t(`theme.${option}`)}
          </label>
        )
      })}
    </div>
  )
}
