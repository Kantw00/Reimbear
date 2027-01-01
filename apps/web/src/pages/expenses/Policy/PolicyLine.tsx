import { formatNumber } from '@reimbear/core'
import type { CSSProperties, ReactNode } from 'react'
import { limitParts } from '../../../expenses/limits.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import styles from './PolicyLine.module.css'

/** Figures that are longer than these become smaller where they have to. */
const USUAL_LENGTH = 6
const isLong = (figures: string) => figures.length > USUAL_LENGTH

/** An amount: the figures large, and the currency small beside them, on the side where the language has it. */
export function AmountFigure({ amount, currency }: { amount: number; currency: string }) {
  const { figures, isCurrencyFirst } = limitParts(amount, currency, useLocale())
  return (
    <strong
      className={styles.figure}
      data-long={isLong(figures) || undefined}
      style={{ '--rb-policy-length': figures.length } as CSSProperties}
    >
      {isCurrencyFirst && <small>{currency}&nbsp;</small>}
      {figures}
      {!isCurrencyFirst && <small>&nbsp;{currency}</small>}
    </strong>
  )
}

/** A number of days, with its unit small beside it: "days", or what the words before it ask for. */
export function DaysFigure({ days, unit }: { days: number; unit?: string }) {
  const { t } = useTranslation()
  const locale = useLocale()
  return (
    <strong className={styles.figure}>
      {formatNumber(days, locale)}
      <small>&nbsp;{unit ?? t('policy.page.line.days', { count: days })}</small>
    </strong>
  )
}

type PolicyLineProps = {
  name: string
  /** What the limit is about, or when it counts. */
  detail?: ReactNode
  /** The words before the figure, such as "up to". */
  lead?: string | undefined
  figure?: ReactNode
  /** The words after it, such as "a night". */
  per?: ReactNode
  /** Takes the whole width below. */
  children?: ReactNode
}

/**
 * A line as a till prints it: what it is at the start, the figure at the end, or below where both have no room. It stands
 * in a `dl`.
 */
export function PolicyLine({ name, detail, lead, figure, per, children }: PolicyLineProps) {
  return (
    <div className={styles.line}>
      <dt>
        <span className={styles.name}>{name}</span>
        {detail && <span className={styles.detail}>{detail}</span>}
      </dt>
      {figure && (
        <dd>
          <span className={styles.main}>
            {lead && <span>{lead} </span>}
            {figure}
          </span>{' '}
          {per && <span className={styles.small}>{per}</span>}
        </dd>
      )}
      {children && <dd className={styles.below}>{children}</dd>}
    </div>
  )
}
