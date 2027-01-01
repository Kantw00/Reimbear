import { formatAmount, formatFigures, keepsTaxesAsPrinted, type TaxMode } from '@reimbear/core'
import { type ReactNode, useState } from 'react'
import { VisuallyHidden } from '../../../components/index.ts'
import { writeDay } from '../../../i18n/days.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { writePercent } from '../../../i18n/percent.ts'
import { ApproveIcon, ReceiptIcon, WarningIcon } from '../../../icons/index.ts'
import { CommentIcon } from './CommentIcon.tsx'
import { ChoiceCell, FigureCell } from './EditableCell.tsx'
import styles from './Review.module.css'
import {
  type BookingLine,
  type Change,
  type Expense,
  isFlagged,
  isUnasked,
  withCategory,
  withRate,
  withVat,
} from './reviewData.ts'
import { useFlagWords } from './useFlagWords.ts'

export type Category = {
  id: string
  name: string
  account?: string | null
  accountName?: string | null
  archived: boolean
}

/** The name of an account, and the category that leads to it where another one leads to the same. */
export function writeAccount({ name, account, accountName }: Omit<Category, 'id' | 'archived'>, none: string): string {
  if (!account) return `${name}: ${none}`
  const named = [account, accountName].filter(Boolean).join(' ')
  return !accountName || accountName === name ? `${account} ${name}` : `${named} (${name})`
}

type ExpenseRowsProps = {
  expense: Expense
  name: string
  /** That of the company. */
  currency: string
  /** Whether this can still be changed, and whether a change is on its way. */
  editable: boolean
  saving: boolean
  ticked: boolean
  isChecked: boolean
  categories: readonly Category[]
  /** The VAT rates of a day, once they are known. */
  rates: readonly number[] | undefined
  /** Asks for them. */
  onRates: () => void
  /** The country of the company, and how it writes down the taxes there. Null while it is not known. */
  home: Home | null
  onCorrect: (change: Change) => void
  onOpen: () => void
  talking: boolean
  onTalk: () => void
}

export type Home = { country: string; taxMode?: TaxMode | undefined }

/** An expense: one row, and one more for each further rate of its VAT. */
export function ExpenseRows(props: ExpenseRowsProps) {
  const { expense, name, currency, ticked, isChecked, onOpen, talking, onTalk } = props
  const { t } = useTranslation()
  const locale = useLocale()
  const flagWords = useFlagWords()
  const { spentOn, companyAmount, amount, lines, receiptId } = expense
  return lines.map((line, index) => {
    const isFirst = index === 0
    return (
      <tr
        key={line.position}
        data-row={`${expense.id}:${line.position}`}
        data-expense={expense.id}
        data-report={expense.report.id}
        data-ticked={ticked || undefined}
        data-further={!isFirst || undefined}
        className={styles.line}
      >
        <td />
        {isFirst && spentOn !== null ? (
          <td className={styles.date} data-stop="date" tabIndex={-1}>
            {writeDay(spentOn, locale, { month: 'short', year: 'unless-this-one' })}
          </td>
        ) : (
          <td className={styles.date} />
        )}
        {isFirst ? (
          <th scope="row" className={styles.text}>
            <button type="button" data-stop="text" tabIndex={-1} className={styles.name} title={name} onClick={onOpen}>
              {name}
            </button>
            {isFlagged(expense) && <Finding words={flagWords(expense, currency)} isChecked={isChecked} />}
          </th>
        ) : (
          <td className={styles.text} />
        )}
        {isFirst ? <AccountCell {...props} line={line} /> : <td className={styles.account} />}
        <RateCell {...props} line={line} />
        <VatCell {...props} line={line} />
        {isFirst ? (
          <td data-end data-stop="amount" tabIndex={-1} className={styles.amount}>
            {companyAmount !== null && formatFigures(companyAmount, currency, locale)}
            {amount !== null && expense.currency !== null && expense.currency !== currency && (
              <small>{formatAmount(amount, expense.currency, locale)}</small>
            )}
          </td>
        ) : (
          <td className={styles.amount} />
        )}
        <td className={styles.icons}>
          {isFirst && receiptId !== null && (
            <button
              type="button"
              data-stop="receipt"
              tabIndex={-1}
              className={styles.icon}
              aria-label={t('accounting.review.receiptOf', { name })}
              onClick={onOpen}
            >
              <ReceiptIcon size={18} />
            </button>
          )}
          {isFirst && (
            <button
              type="button"
              data-stop="comments"
              tabIndex={-1}
              className={styles.icon}
              aria-expanded={talking}
              aria-label={t('accounting.review.commentsOn', { name })}
              onClick={onTalk}
            >
              <CommentIcon size={18} />
            </button>
          )}
        </td>
      </tr>
    )
  })
}

/**
 * What is to check about an expense, on one line. Pressed, by the pointer or with Enter, it takes the lines that it
 * needs: a column is too narrow for both values of each field that was changed.
 */
function Finding({ words, isChecked }: { words: string; isChecked: boolean }) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const short = isChecked ? t('accounting.review.checked') : words
  return (
    <button
      type="button"
      data-stop="finding"
      tabIndex={-1}
      className={styles.finding}
      title={words}
      aria-expanded={isOpen}
      onClick={() => setOpen(!isOpen)}
    >
      {isChecked ? <ApproveIcon size={15} /> : <WarningIcon size={15} />}
      <span className={isOpen ? undefined : styles.cut}>{isOpen && isChecked ? `${short} · ${words}` : short}</span>
    </button>
  )
}

type CellProps = ExpenseRowsProps & { line: BookingLine }

/** A value that nobody changes here. The arrows reach it, so that it is heard too. */
function PlainCell({
  column,
  className,
  end,
  children,
}: {
  column: string
  className?: string | undefined
  end?: boolean
  children: ReactNode
}) {
  return (
    <td data-stop={column} tabIndex={-1} data-end={end || undefined} className={className}>
      {children}
    </td>
  )
}

function AccountCell({ expense, name, line, editable, saving, categories, onCorrect }: CellProps) {
  const { t } = useTranslation()
  const none = t('accounting.review.noAccount')
  const { account, accountName } = line.booked
  const isMissing = line.problems.includes('ACCOUNT_MISSING')
  const isWrong = isMissing || line.problems.includes('ACCOUNT_INVALID')
  const words =
    account === null
      ? [expense.category?.name, none].filter(Boolean).join(', ')
      : [account, accountName ?? t('accounting.review.noAccountName')].join(' ')
  const drawn = (
    <>
      {isWrong && <WarningIcon size={15} />}
      <span>{words}</span>
    </>
  )
  if (!editable) {
    return (
      <PlainCell column="account" className={styles.account}>
        {drawn}
      </PlainCell>
    )
  }
  const own = expense.category
  const offered = categories.filter(({ id, archived }) => !archived || id === own?.id)
  // Also while the categories are not here, the field says what is there now.
  const isOwnMissing = !offered.some(({ id }) => id === own?.id)
  return (
    <td className={styles.account}>
      <ChoiceCell
        column="account"
        label={t('accounting.review.accountOf', { name })}
        words={words}
        saving={saving}
        marked={isWrong}
        value={own?.id ?? ''}
        options={[
          ...(isOwnMissing ? [{ value: own?.id ?? '', label: own === null ? none : words }] : []),
          ...offered.map((category) => ({ value: category.id, label: writeAccount(category, none) })),
        ]}
        onSave={(id) => onCorrect(withCategory(id))}
      >
        {drawn}
      </ChoiceCell>
    </td>
  )
}

/**
 * Taxes as printed stay in the cost, those of another country and those that the company keeps so: their lines have no
 * rate to choose.
 */
const isForeign = ({ taxes, country }: Expense, home: Home | null) =>
  taxes.length > 0 || (home !== null && country !== null && keepsTaxesAsPrinted(country, home))

function RateCell(props: CellProps) {
  const { expense, name, line, editable, saving, rates, onRates, onCorrect, home } = props
  const { t } = useTranslation()
  const locale = useLocale()
  const { lines, taxes, currency } = expense
  const onPart =
    lines.length > 1 && currency !== null
      ? t('accounting.review.onPart', { amount: formatFigures(line.gross, currency, locale) })
      : null
  const part = onPart && <small>{onPart}</small>
  if (isForeign(expense, home)) {
    const printed = taxes.map(({ label, rate }) => (rate === null ? label : `${label} ${writePercent(rate, locale)}`))
    return (
      <PlainCell column="rate" className={styles.rate}>
        <span>{taxes.length > 0 ? t('accounting.review.foreignTax') : t('accounting.review.noVat')}</span>
        {taxes.length > 0 && <small title={printed.join(', ')}>{printed.join(', ')}</small>}
      </PlainCell>
    )
  }
  const none = isUnasked(expense, line) ? t('accounting.review.rateUnknown') : t('accounting.review.noVat')
  const written = (rate: number) => (rate === 0 ? none : writePercent(rate, locale))
  const words = written(line.vatRate)
  if (!editable) {
    return (
      <PlainCell column="rate" className={styles.rate}>
        <span>{words}</span>
        {part}
      </PlainCell>
    )
  }
  const offered = [...new Set([line.vatRate, ...(rates ?? []), 0])].sort((a, b) => b - a)
  return (
    <td className={styles.rate}>
      <ChoiceCell
        column="rate"
        label={
          lines.length > 1
            ? t('accounting.review.rateOfLine', { name, line: line.position })
            : t('accounting.review.rateOf', { name })
        }
        words={onPart ? `${words}, ${onPart}` : words}
        saving={saving}
        value={String(line.vatRate)}
        options={offered.map((rate) => ({ value: String(rate), label: written(rate) }))}
        onOpen={onRates}
        onSave={(rate) => onCorrect(withRate(line.position, Number(rate)))}
      >
        <span>{words}</span> {part}
      </ChoiceCell>
    </td>
  )
}

function VatCell({ expense, name, line, currency, editable, saving, onCorrect, home }: CellProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  if (line.vatRate === 0 || isForeign(expense, home)) {
    return (
      <PlainCell column="vat" className={styles.vat}>
        {null}
      </PlainCell>
    )
  }
  const { booked, problems } = line
  const words = formatFigures(booked.vat, currency, locale)
  const isWrong = problems.includes('VAT_ACCOUNT_MISSING')
  const noAccount = isWrong ? t('accounting.review.noVatAccount') : null
  const recovered =
    booked.percent < 100
      ? t('accounting.review.recovered', { percent: writePercent(booked.percent * 100, locale) })
      : null
  const drawn = (
    <>
      {noAccount && (
        <>
          <WarningIcon size={15} />
          <VisuallyHidden>{noAccount}</VisuallyHidden>
        </>
      )}
      <span className={styles.stacked}>
        {/* One stands above the other. The space parts them where the cell is read as text, as its name does. */}
        {words} {recovered && <small>{recovered}</small>}
      </span>
    </>
  )
  if (!editable) {
    return (
      <PlainCell column="vat" end className={styles.vat}>
        {drawn}
      </PlainCell>
    )
  }
  const own = expense.currency ?? currency
  return (
    <td data-end className={styles.vat}>
      <FigureCell
        column="vat"
        label={
          expense.lines.length > 1
            ? t('accounting.review.vatOfLine', { name, line: line.position })
            : t('accounting.review.vatOf', { name })
        }
        words={[words, recovered, noAccount].filter((part) => part !== null).join(', ')}
        saving={saving}
        marked={isWrong}
        value={line.vat}
        currency={own}
        most={line.gross}
        onSave={(vat) => onCorrect(withVat(line.position, vat))}
      >
        {drawn}
      </FigureCell>
    </td>
  )
}
