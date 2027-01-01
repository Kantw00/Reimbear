import type { ReactNode } from 'react'
import { Badge, Checkbox, VisuallyHidden } from '../../../components/index.ts'
import { ITEM } from '../../../expenses/lastList.ts'
import { type FoundByPolicy, useFlagWithAmount } from '../../../expenses/policy/useFound.ts'
import { useTranslation } from '../../../i18n/index.ts'
import refusals from '../../../i18n/locales/en/refusals.json' with { type: 'json' }
import type { Names } from './ExpenseFacts.tsx'
import styles from './ExpenseLine.module.css'
import type { LooseExpense } from './reportData.ts'
import { useWords } from './words.ts'

/** A list that stays calm with many items: one line for each on a computer, two short ones on a phone. */
export function Lines({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.lines}>
      <ul aria-label={label}>{children}</ul>
    </div>
  )
}

type ExpenseLineProps = {
  expense: Omit<LooseExpense, 'findings'> & {
    findings: readonly (Omit<FoundByPolicy, 'rule'> & { level: 'warn' | 'block' })[]
    /** What accounting changed, if it did. */
    corrected?: object
  }
  names: Names
  /** The currency of the company. */
  currency: string
  /** What a press on the line does. Without it, a press ticks its box. */
  onOpen?: () => void
  isTicked?: boolean
  onTick?: (isTicked: boolean) => void
  /** What stands at the end of the line, and what is open under it. */
  end?: ReactNode
  children?: ReactNode
}

/** One expense: what it is, when, what holds it back or is odd about it, and what it costs. */
export function ExpenseLine({
  expense,
  names,
  currency,
  onOpen,
  isTicked = false,
  onTick,
  end,
  children,
}: ExpenseLineProps) {
  const { t } = useTranslation()
  const { money, nameOf, dayOf } = useWords()
  const name = nameOf(expense)
  const { spentOn, categoryId, amount, companyAmount, currency: paidIn } = expense
  const day = spentOn && dayOf(spentOn)
  const category = categoryId && names.get(categoryId)
  return (
    <li {...{ [ITEM]: expense.id }}>
      <div className={styles.line}>
        {onOpen ? (
          <button type="button" className={styles.name} onClick={onOpen}>
            {name}
          </button>
        ) : (
          <Checkbox
            className={styles.choice}
            checked={isTicked}
            onChange={(event) => onTick?.(event.target.checked)}
            label={name}
          />
        )}
        <span className={styles.second}>
          <span className={styles.where}>
            {day && <span className={styles.day}>{day}</span>}
            {category && <span className={styles.category}>{day ? `, ${category}` : category}</span>}
          </span>
          <Marks expense={expense} currency={currency} />
        </span>
        {amount !== null && paidIn !== null && paidIn !== currency && (
          <small className={styles.foreign}>
            <VisuallyHidden>{t('expenses.parts.amount.paid')} </VisuallyHidden>
            {money(amount, paidIn)}
          </small>
        )}
        <strong className={styles.counted}>{companyAmount !== null && money(companyAmount, currency)}</strong>
        {end && <span className={styles.end}>{end}</span>}
      </div>
      {children}
    </li>
  )
}

const MISSING = refusals.missing
const FLAGS = refusals.findings
const isMissing = (field: string): field is keyof typeof MISSING => Object.hasOwn(MISSING, field)
const isFlag = (kind: string): kind is keyof typeof FLAGS => Object.hasOwn(FLAGS, kind)

/** The first thing to do or to look at, in two or three words, and how many more there are. */
function Marks({
  expense: { missing, findings, corrected },
  currency,
}: Pick<ExpenseLineProps, 'expense' | 'currency'>) {
  const { t } = useTranslation()
  const withAmount = useFlagWithAmount()
  const flag = (finding: (typeof findings)[number]) =>
    withAmount(t(isFlag(finding.kind) ? `reports.flags.${finding.kind}` : 'reports.flags.other'), finding, currency)
  const blocking = findings.filter(({ level }) => level === 'block')
  const held = [
    ...missing.map((field) => t(isMissing(field) ? `reports.missing.${field}` : 'reports.missing.other')),
    ...blocking.map(flag),
  ]
  const odd = [
    ...(corrected ? [t('reports.list.corrected')] : []),
    ...findings.filter(({ level }) => level === 'warn').map(flag),
  ]
  const [first, ...others] = new Set([...held, ...odd])
  if (first === undefined) return null
  return (
    <span className={styles.marks}>
      <Badge tone={held.length > 0 ? 'danger' : 'warning'} className={styles.mark}>
        {first}
      </Badge>
      {others.length > 0 && (
        <small>
          <span aria-hidden="true">+{others.length}</span>
          <VisuallyHidden>, {others.join(', ')}</VisuallyHidden>
        </small>
      )}
    </span>
  )
}
