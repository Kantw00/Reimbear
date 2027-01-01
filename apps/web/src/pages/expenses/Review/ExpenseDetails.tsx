import { formatAmount, formatDistance, formatPriceIn, type RegionalLocale, unitOf } from '@reimbear/core'
import { Fragment, type ReactNode } from 'react'
import { api } from '../../../api/client.ts'
import { useErrorText } from '../../../api/errors.ts'
import { useApi, usePolling } from '../../../api/useApi.ts'
import { Alert, Badge, Button, Dialog, Select, Skeleton } from '../../../components/index.ts'
import { Findings, ReceiptView } from '../../../expenses/index.ts'
import { missingIn } from '../../../expenses/policy/answer.ts'
import { Unchecked } from '../../../expenses/policy/Unchecked.tsx'
import { useFactWords } from '../../../expenses/policy/useFactWords.ts'
import { writeDay } from '../../../i18n/days.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { writePercent } from '../../../i18n/percent.ts'
import styles from './ExpenseDetails.module.css'
import { type Expense, isFlagged, type Mark, marksOf } from './reviewData.ts'
import { writeRead } from './writeRead.ts'

type ExpenseDetailsProps = {
  expense: Expense
  name: string
  currency: string
  isChecked: boolean
  onCheck: () => void
  /** The projects to choose from, or null where nothing is changed any more. */
  projects: readonly { id: string; name: string }[] | null
  saving: boolean
  onProject: (id: string | null) => void
  onClose: () => void
}

/** An expense with all that there is to check: its receipt, what was found, and each field with what was read of it. */
export function ExpenseDetails({
  expense,
  name,
  currency,
  isChecked,
  onCheck,
  projects,
  saving,
  onProject,
  onClose,
}: ExpenseDetailsProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  // It is no finding: accounting reads it here, and nothing on the line asks to check it.
  const unchecked = missingIn(expense.policy)
  const problems = [...new Set(expense.lines.flatMap((line) => line.problems))]
  return (
    <Dialog
      open
      onClose={onClose}
      title={name}
      actions={isFlagged(expense) && !isChecked && <Button onClick={onCheck}>{t('accounting.review.check')}</Button>}
    >
      {problems.length > 0 && (
        <Alert kind="warning">
          {problems.map((problem) => (
            <p key={problem}>{errorText(problem)}</p>
          ))}
        </Alert>
      )}
      <Findings findings={expense.findings} />
      {unchecked.length > 0 && <Unchecked facts={unchecked} />}
      <Facts expense={expense} currency={currency} />
      {projects !== null && (
        <Select
          label={t('accounting.review.project')}
          value={expense.project?.id ?? ''}
          aria-busy={saving || undefined}
          onChange={(event) => onProject(event.target.value || null)}
        >
          <option value="">{t('accounting.review.noProject')}</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </Select>
      )}
      {expense.receiptId === null ? (
        expense.kind === 'purchase' && <p>{t('accounting.review.noReceipt')}</p>
      ) : (
        <Receipt id={expense.receiptId} />
      )}
    </Dialog>
  )
}

const PENDING = 2000

function Receipt({ id }: { id: string }) {
  const errorText = useErrorText()
  const { data, code, reload } = useApi(() => api.GET('/api/receipts/{id}', { params: { path: { id } } }), [id])
  usePolling(reload, data?.preview.state === 'pending' ? PENDING : null)
  if (data === null) {
    return code === null ? <Skeleton shape="block" height="16rem" /> : <Alert kind="danger">{errorText(code)}</Alert>
  }
  return <ReceiptView receipt={data} />
}

type Fact = { field: string; label: string; value: ReactNode }

/** The fields of an expense. Below one that was changed or typed by hand stands, in quiet type, what was read. */
function Facts({ expense, currency }: { expense: Expense; currency: string }) {
  const { t } = useTranslation()
  const locale = useLocale()
  const marks = marksOf(expense)
  const words = useFactWords()
  const countries = new Intl.DisplayNames(locale, { type: 'region' })

  const { spentOn, merchant, merchantLatin, country, amount, companyAmount, category, note, trip, rate } = expense
  const isConverted = expense.currency !== null && expense.currency !== currency
  const money = (value: number, of: string | null) => formatAmount(value, of ?? currency, locale)
  /** What one unit of the currency that was paid is worth to the company. */
  const writeExchange = (of: string) => formatPriceIn(of, currency, locale, { least: 0, most: 10 })
  const facts: Fact[] = [
    { field: 'merchant', label: t('accounting.review.fields.merchant'), value: merchant },
    { field: 'merchantLatin', label: t('accounting.review.fields.merchantLatin'), value: merchantLatin },
    { field: 'trip', label: t('accounting.review.fields.trip'), value: trip && `${trip.from} – ${trip.to}` },
    // Shown only when it has something to say, as the currency is.
    {
      field: 'distance',
      label: t('accounting.review.fields.distance'),
      value: marks.has('distance') && trip && formatDistance(trip, unitOf(trip), locale),
    },
    {
      field: 'spentOn',
      label: t('accounting.review.fields.spentOn'),
      value: spentOn && writeDay(spentOn, locale),
    },
    { field: 'country', label: t('accounting.review.fields.country'), value: country && countries.of(country) },
    { field: 'amount', label: t('accounting.review.fields.amount'), value: amount && money(amount, expense.currency) },
    // Shown only when it has something to say: the total already names it.
    {
      field: 'currency',
      label: t('accounting.review.fields.currency'),
      value: marks.has('currency') && expense.currency,
    },
    {
      field: 'companyAmount',
      label: t('accounting.review.fields.companyAmount', { currency }),
      value:
        isConverted &&
        companyAmount !== null &&
        [money(companyAmount, currency), rate && t('accounting.review.atRate', { rate: writeExchange(rate) })]
          .filter(Boolean)
          .join(', '),
    },
    { field: 'taxes', label: t('accounting.review.fields.taxes'), value: writeTaxes(expense, locale) },
    // The answer has no tip of its own: it is in the total. It stands here only when the reading was not sure of it.
    { field: 'tip', label: t('accounting.review.fields.tip'), value: null },
    { field: 'category', label: t('accounting.review.fields.category'), value: category?.name },
    { field: 'note', label: t('accounting.review.fields.note'), value: note },
    // What is said for the policy is no matter of accounting. Here it only says what was changed of it.
    ...expense.findings
      .flatMap(({ detail }) => detail?.fields ?? [])
      .flatMap(({ field, sent }): Fact[] => {
        const label = words.nameOf(field)
        return label === null ? [] : [{ field, label, value: words.write(field, sent) }]
      }),
  ]

  const quiet = (field: string, { kind, read }: Mark) => {
    if (kind === 'doubted' || kind === 'confirmed') return null
    if (kind === 'distance' && read !== null) {
      return t('accounting.review.measured', { value: writeRead(field, read, locale, trip ? unitOf(trip) : 'km') })
    }
    return read === null
      ? t('accounting.review.nothingRead')
      : t('accounting.review.wasRead', {
          value:
            read === '' ? t('accounting.review.nothing') : (words.write(field, read) ?? writeRead(field, read, locale)),
        })
  }

  return (
    <dl className={styles.facts}>
      {facts
        .filter(({ field, value }) => value || marks.has(field))
        .map(({ field, label, value }) => {
          const mark = marks.get(field)
          return (
            <div key={field}>
              <dt>{label}</dt>
              <dd>
                {value || (field !== 'tip' && t('accounting.review.nothing'))}
                {mark && (
                  <Fragment>
                    {' '}
                    <Badge tone="warning">{t(`accounting.review.marks.${mark.kind}`)}</Badge>
                    <small>{quiet(field, mark)}</small>
                  </Fragment>
                )}
              </dd>
            </div>
          )
        })}
    </dl>
  )
}

/** By rate, the VAT is in the lines. Elsewhere the taxes are as printed. */
function writeTaxes({ lines, taxes, currency }: Expense, locale: RegionalLocale): string {
  if (currency === null) return ''
  const parts =
    taxes.length > 0
      ? taxes.map(({ label, rate, amount }) => ({
          words: rate === null ? label : `${label} ${writePercent(rate, locale)}`,
          amount,
        }))
      : lines
          .filter(({ vatRate }) => vatRate !== 0)
          .map(({ vatRate, vat }) => ({ words: writePercent(vatRate, locale), amount: vat }))
  return parts.map(({ words, amount }) => `${words}: ${formatAmount(amount, currency, locale)}`).join(', ')
}
