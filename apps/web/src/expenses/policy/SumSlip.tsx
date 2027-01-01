import { formatFigures } from '@reimbear/core'
import type { ReactNode } from 'react'
import { VisuallyHidden } from '../../components/index.ts'
import { writeDay } from '../../i18n/days.ts'
import { useLocale, useTranslation } from '../../i18n/index.ts'
import { writeLimit } from '../limits.ts'
import type { Above, Limit } from './answer.ts'
import styles from './Slip.module.css'
import { Slip } from './Slip.tsx'
import { usePolicyWords } from './usePolicyWords.ts'

/** So many expenses of a sum have a line of their own. What the earlier ones come to stands in one. */
const MOST_ROWS = 6

/** An expense as far as its slip names it. */
export type Judged = { id: string; spentOn: string | null; city: string | null; meal: Limit['meal'] }

type SumSlipProps = {
  above: Above
  expense: Judged
  /** The currency of the company. */
  currency: string
  heading: 'h2' | 'h3'
  /** For whoever approves: to the last digit, and with the share. */
  exact?: boolean
  isNew?: boolean
  children?: ReactNode
}

/**
 * The sum that nobody has to do: how much is above the limit first, then what leads to it. The owner of the expense
 * writes the reason on the same slip that their manager reads.
 */
export function SumSlip({ above, expense, currency, heading, exact = false, isNew = false, children }: SumSlipProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const words = usePolicyWords({ currency, exact })
  const { limit, level, rule } = above
  const { counted, unit } = limit
  const rows = useRows(above, expense)
  const isSum = unit === 'day' || unit === 'month' || unit === 'year'
  const figures = (amount: number) => formatFigures(amount, currency, locale)
  const isMealsOfDay = rule === 'meals' && isSum && rows.length > 1 && expense.spentOn !== null
  return (
    <Slip
      label={t('policy.sum.label')}
      level={level}
      title={words.above(above)}
      heading={heading}
      exact={exact}
      isNew={isNew}
      figures={
        <>
          <Strip parts={rows} limit={limit.limit} total={counted} mark={writeLimit(limit.limit, currency, locale)} />
          <table>
            <caption>
              {isMealsOfDay ? (
                t('policy.sum.mealsOn', { day: writeDay(expense.spentOn ?? '', locale) })
              ) : (
                <VisuallyHidden>{t('policy.sum.caption', { currency })}</VisuallyHidden>
              )}
            </caption>
            <tbody>
              {rows.map(({ id, label, detail, amount }) => (
                <tr key={id}>
                  <th scope="row">
                    {label} {detail && <small>{detail}</small>}
                  </th>
                  <td>{figures(amount)}</td>
                </tr>
              ))}
              {isSum && rows.length > 1 && (
                <tr className={styles.together}>
                  <th scope="row">{t(`policy.sum.together.${unit}`)}</th>
                  <td>{figures(counted)}</td>
                </tr>
              )}
              <tr className={styles.limit}>
                <th scope="row">
                  {t('policy.sum.limit')} <small>{words.per({ ...limit, city: expense.city })}</small>
                </th>
                <td>{figures(limit.limit)}</td>
              </tr>
            </tbody>
          </table>
        </>
      }
    >
      {children}
    </Slip>
  )
}

type Row = { id: string; label: string; detail?: string | null; amount: number }

/**
 * What a sum is made of, this expense at the end. Whoever approves gets no parts: they read what it comes to, and not
 * what else the person bought.
 */
function useRows({ limit, rule }: Above, { id, meal }: Judged): Row[] {
  const { t } = useTranslation()
  const locale = useLocale()
  const { parts, counted, unit, times } = limit
  const ofMeals = rule === 'meals' || rule === 'guests'

  if (unit === 'night') return [{ id, label: t('policy.sum.paid.night', { count: times }), amount: counted }]
  const own = t(`policy.sum.paid.${ofMeals ? (meal ?? 'meal') : 'expense'}`)
  if (unit !== 'day' && unit !== 'month' && unit !== 'year') return [{ id, label: own, amount: counted }]
  if (parts === undefined) return [{ id, label: t(`policy.sum.together.${unit}`), amount: counted }]

  const shown = parts.slice(-MOST_ROWS)
  const before = counted - shown.reduce((sum, { amount }) => sum + amount, 0)
  // Two meals of one name on a day are told apart by where they were.
  const isTwice = (one: (typeof shown)[number]) => shown.filter((other) => other.meal === one.meal).length > 1
  return [
    ...(before > 0 ? [{ id: 'earlier', label: t('policy.sum.parts.earlier'), amount: before }] : []),
    ...shown.map((part): Row => {
      const { expenseId, name, spentOn, amount } = part
      if (expenseId === id) return { id, label: own, amount }
      if (ofMeals && part.meal !== null) {
        return { id: expenseId, label: t(`policy.sum.parts.${part.meal}`), detail: isTwice(part) ? name : null, amount }
      }
      const day = unit !== 'day' && spentOn !== null ? writeDay(spentOn, locale, { year: 'unless-this-one' }) : null
      return {
        id: expenseId,
        label: name ?? t(`policy.sum.parts.${ofMeals ? 'meal' : 'expense'}`),
        detail: day,
        amount,
      }
    }),
  ]
}

type StripProps = { parts: readonly Row[]; limit: number; total: number; mark: string }

/** Where the limit stands so near the start, its amount has more room behind the mark than before it. */
const EARLY = 0.4

/** What was paid as a strip, torn where the limit is. The words and the figures beside it say the same. */
function Strip({ parts, limit, total, mark }: StripProps) {
  const share = (amount: number) => `${(amount / total) * 100}%`
  return (
    <div className={styles.strip} aria-hidden="true" data-early={limit / total < EARLY || undefined}>
      {parts.map(({ id, amount }) => (
        <span key={id} className={styles.part} style={{ width: share(amount) }} />
      ))}
      <span className={styles.above} style={{ insetInlineStart: share(limit) }} />
      <span className={styles.mark} style={{ insetInlineStart: share(limit) }}>
        <span>{mark}</span>
      </span>
    </div>
  )
}
