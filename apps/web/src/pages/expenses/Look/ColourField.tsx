import { type Adjustment, contrast, reimbearTheme } from '@reimbear/theme'
import { Alert } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './ColourField.module.css'

type ColourFieldProps = {
  label: string
  /** Where the colour is used, with the colour itself. */
  about: string
  value: string
  /** The shades that take its place where it would be hard to read. */
  adjusted: Adjustment[]
  onChange: (colour: string) => void
}

/** A colour of the company, with what the pages use in its place where it cannot be read. */
export function ColourField({ label, about, value, adjusted, onChange }: ColourFieldProps) {
  const { t } = useTranslation()
  const light = adjusted.find(({ mode }) => mode === 'light')
  const dark = adjusted.find(({ mode }) => mode === 'dark')
  return (
    <div className={styles.field}>
      <label className={styles.colour}>
        <input type="color" value={value} onChange={(event) => onChange(event.target.value)} />
        <span>
          <span className={styles.label}>{label}</span>
          <span className={styles.about}>{about}</span>
        </span>
      </label>
      {light && (
        <Alert kind="warning">
          <Shade colour={light.to}>
            {t(isDarker(light) ? 'configure.look.adjusted.darker' : 'configure.look.adjusted.light', {
              shade: light.to.toUpperCase(),
            })}
          </Shade>
        </Alert>
      )}
      {/* Nearly every colour that suits a light page has another shade on a dark one: this is no warning. */}
      {dark && (
        <div className={styles.about}>
          <Shade colour={dark.to}>{t('configure.look.adjusted.dark', { shade: dark.to.toUpperCase() })}</Shade>
        </div>
      )}
    </div>
  )
}

function isDarker({ from, to }: Adjustment): boolean {
  const { background } = reimbearTheme.colors.light
  return contrast(to, background) > contrast(from, background)
}

function Shade({ colour, children }: { colour: string; children: string }) {
  return (
    <span className={styles.shade}>
      <span className={styles.swatch} style={{ background: colour }} />
      <span>{children}</span>
    </span>
  )
}
