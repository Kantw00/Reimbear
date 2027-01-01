import { formatAmount } from '@reimbear/core'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Badge, Checkbox, VisuallyHidden } from '../../../components/index.ts'
import { ITEM } from '../../../expenses/lastList.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import styles from './Lines.module.css'

type LinesProps = {
  label: string
  /** The list has boxes to tick, actions at the end of its lines, or both. Its columns leave room for them. */
  ticks?: boolean
  actions?: boolean
  children: ReactNode
}

/** A list that stays calm with twenty items: one line for each on a computer, two short ones on a phone. */
export function Lines({ label, ticks = false, actions = false, children }: LinesProps) {
  return (
    <div className={styles.lines}>
      <ul aria-label={label} data-ticks={ticks || undefined} data-actions={actions || undefined}>
        {children}
      </ul>
    </div>
  )
}

/** An amount with more characters than `CHF 100’991.04` leaves no room for a name beside it on a phone. */
const LONGEST_BESIDE = 14
/** The same for what was paid in other currencies, which is written smaller: `incl. USD 1,234.56`. */
const LONGEST_PAID_BESIDE = 18

type LineProps = {
  /** The id of the item, by which the focus finds its line. */
  id: string
  name: string
  /** Where the whole line leads. */
  to: string
  ticked?: boolean
  onTick?: (ticked: boolean) => void
  /** The day, and what tells it from the others of that day. */
  where: string
  /** What is missing, or how far it is. On a phone it takes the place of the day. */
  state?: ReactNode
  /** Null while the amount is not known. */
  amount: number | null
  currency: string
  /** What was paid in other currencies, by currency. */
  paid?: ReadonlyMap<string, number>
  /** Whether that is all of the amount, and not a part of it. */
  isAllPaidSo?: boolean
  /** What can be done without opening the item. */
  action?: ReactNode
}

export function Line({
  id,
  name,
  to,
  ticked = false,
  onTick,
  where,
  state,
  amount,
  currency,
  paid = new Map(),
  isAllPaidSo = false,
  action,
}: LineProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const select = t('expenses.home.lines.select', { name })
  const sum = amount === null ? '' : formatAmount(amount, currency, locale)
  const sumsPaid = [...paid].map(([code, paid]) => {
    const written = formatAmount(paid, code, locale)
    return { code, text: isAllPaidSo ? written : `${t('expenses.home.lines.incl')} ${written}` }
  })
  const isLong = sum.length > LONGEST_BESIDE || sumsPaid.map(({ text }) => text).join(' ').length > LONGEST_PAID_BESIDE
  return (
    <li className={styles.line} data-long={isLong || undefined} {...{ [ITEM]: id }}>
      {onTick && (
        <Checkbox
          className={styles.tick}
          checked={ticked}
          onChange={(event) => onTick(event.target.checked)}
          label={<VisuallyHidden>{select}</VisuallyHidden>}
        />
      )}
      <Link to={to} className={styles.name}>
        {name}
      </Link>
      <span className={styles.second}>
        <span className={styles.where}>{where}</span>
        {state && <span className={styles.state}>{state}</span>}
      </span>
      {paid.size > 0 && (
        <small className={styles.paid}>
          {isAllPaidSo && <VisuallyHidden>{t('expenses.parts.amount.paid')} </VisuallyHidden>}
          {sumsPaid.map(({ code, text }) => (
            <span key={code}>{text}</span>
          ))}
        </small>
      )}
      <strong className={styles.amount}>{sum}</strong>
      {action && <span className={styles.action}>{action}</span>}
    </li>
  )
}

/** What holds an item back, or what happened to it, in a few words. */
export function Flag({ tone = 'danger', children }: { tone?: 'danger' | 'warning'; children: ReactNode }) {
  return (
    <Badge tone={tone} className={styles.flag}>
      {children}
    </Badge>
  )
}

type LineActionProps = {
  /** The name of the item, for those who hear the action without its line. */
  of: string
  children: ReactNode
} & ({ to: string } | { onClick: () => void; busy: boolean })

/** The action at the end of a line. While something is being sent, no second press is heard. */
export function LineAction({ of, children, ...does }: LineActionProps) {
  const words = (
    <>
      {children}
      <VisuallyHidden>: {of}</VisuallyHidden>
    </>
  )
  if ('to' in does) return <Link to={does.to}>{words}</Link>
  return (
    <button type="button" aria-disabled={does.busy || undefined} onClick={does.onClick}>
      {words}
    </button>
  )
}
