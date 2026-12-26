import { useMemo } from 'react'
import type { KeyState } from '../../../expenses/reading/readingRoutes.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { useTheme } from '../../../theme/ThemeProvider.tsx'
import styles from './Journey.module.css'

type JourneyProps = {
  provider: string
  /** `on` while receipts are read, or why nothing leaves. */
  state: 'on' | 'nothing' | KeyState
}

/** What stays on the server, and the one thing that crosses its edge. */
export function Journey({ provider, state }: JourneyProps) {
  const { t } = useTranslation()
  const isSending = state === 'on'
  const received =
    state === 'on'
      ? t('configure.reading.journey.receives', { provider, sent: t('configure.reading.sent', { provider }) })
      : t(
          state === 'off'
            ? 'configure.reading.journey.waiting'
            : state === 'refused'
              ? 'configure.reading.journey.refused'
              : 'configure.reading.journey.nothing',
        )
  return (
    <section className={styles.journey} aria-labelledby="reading-journey" data-sending={isSending || undefined}>
      <h2 id="reading-journey">{t(isSending ? 'configure.reading.journey.on' : 'configure.reading.journey.off')}</h2>
      <div className={styles.server}>
        <div className={styles.place}>
          <h3>{t('configure.reading.journey.server')}</h3>
          <p>{t('configure.reading.journey.stays')}</p>
        </div>
        <Slip />
      </div>
      <div className={styles.provider}>
        <div className={styles.place}>
          <h3>{provider}</h3>
          <p>{received}</p>
        </div>
      </div>
    </section>
  )
}

/** A receipt as a drawing: bars for its words. Paper stays paper when the screen is dark. */
function Slip() {
  const { theme } = useTheme()
  const { background, text, border } = theme.colors.light
  const paper = useMemo(
    () => ({ '--slip-paper': background, '--slip-ink': text, '--slip-line': border }) as React.CSSProperties,
    [background, text, border],
  )
  return (
    <div className={styles.slip} style={paper} aria-hidden="true">
      <i data-part="shop" />
      <i data-part="day" />
      <span />
      {['a', 'b', 'c'].map((line) => (
        <div key={line}>
          <i data-line={line} />
          <i data-part="price" />
        </div>
      ))}
      <span />
      <div data-part="total">
        <i />
        <i />
      </div>
    </div>
  )
}
