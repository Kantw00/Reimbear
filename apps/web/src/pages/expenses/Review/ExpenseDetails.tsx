import { formatAmount } from '@reimbear/core'
import { Fragment, type ReactNode } from 'react'
import { api } from '../../../api/client.ts'
import { useErrorText } from '../../../api/errors.ts'
import { useApi, usePolling } from '../../../api/useApi.ts'
import { Alert, Badge, Button, Dialog, Select, Skeleton } from '../../../components/index.ts'
import { Findings, ReceiptView } from '../../../expenses/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './ExpenseDetails.module.css'
import { writeDay, writeRate } from './figures.ts'
import { type Expense, isFlagged, type Mark, marksOf } from './reviewData.ts'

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
  const { t, i18n } = useTranslation()
  const { language } = i18n
  const marks = marksOf(expense)
  const countries = new Intl.DisplayNames(language, { type: 'region' })

  const { spentOn, merchant, merchantLatin, country, amount, companyAmount, category, note, trip, rate } = expense
  const isConverted = expense.currency !== null && expense.currency !== currency
  const money = (value: number, of: string | null) => formatAmount(value, of ?? currency, language)
  const facts: Fact[] = [
    { field: 'merchant', label: t('accounting.review.fields.merchant'), value: merchant },
    { field: 'merchantLatin', label: t('accounting.review.fields.merchantLatin'), value: merchantLatin },
    { field: 'trip', label: t('accounting.review.fields.trip'), value: trip && `${trip.from} – ${trip.to}` },
    {
      field: 'spentOn',
      label: t('accounting.review.fields.spentOn'),
      value: spentOn && writeDay(spentOn, language, 'long'),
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
        [money(companyAmount, currency), rate && t('accounting.review.atRate', { rate })].filter(Boolean).join(', '),
    },
    { field: 'taxes', label: t('accounting.review.fields.taxes'), value: writeTaxes(expense, language) },
    // The answer has no tip of its own: it is in the total. It stands here only when the reading was not sure of it.
    { field: 'tip', label: t('accounting.review.fields.tip'), value: null },
    { field: 'category', label: t('accounting.review.fields.category'), value: category?.name },
    { field: 'note', label: t('accounting.review.fields.note'), value: note },
  ]

  /** A value of the reading, as the field shows its own. */
  function writeRead(field: string, read: string): string {
    if (read === '') return t('accounting.review.nothing')
    if (field === 'spentOn') return writeDay(read, language, 'long')
    return field === 'country' ? (countries.of(read) ?? read) : read
  }
  const quiet = (field: string, { kind, read }: Mark) => {
    if (kind === 'doubted' || kind === 'confirmed') return null
    return read === null
      ? t('accounting.review.nothingRead')
      : t('accounting.review.wasRead', { value: writeRead(field, read) })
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

/** At home the VAT is in the lines. In another country the taxes are as printed. */
function writeTaxes({ lines, taxes, currency }: Expense, language: string): string {
  if (currency === null) return ''
  const parts =
    taxes.length > 0
      ? taxes.map(({ label, rate, amount }) => ({
          words: rate === null ? label : `${label} ${writeRate(rate, language)}`,
          amount,
        }))
      : lines
          .filter(({ vatRate }) => vatRate !== 0)
          .map(({ vatRate, vat }) => ({ words: writeRate(vatRate, language), amount: vat }))
  return parts.map(({ words, amount }) => `${words}: ${formatAmount(amount, currency, language)}`).join(', ')
}
