import { TextField } from '../../../components/index.ts'
import { AmountField } from '../../../expenses/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { CloseIcon } from '../../../icons/index.ts'
import { type Form, type FormContext, LABEL_LENGTH, newTax, nextKey, parsePercent, type TaxDraft } from './form.ts'
import styles from './Lines.module.css'
import page from './NewExpense.module.css'
import { ReadMark } from './ReadMark.tsx'
import { amountRead } from './readingFields.ts'
import { Tip } from './Tip.tsx'
import type { ReadFields } from './useReadFields.ts'

/** As many as the server takes. */
const MOST_TAXES = 10

type ForeignTaxesProps = {
  form: Form
  context: FormContext
  reading: ReadFields
  error: string | undefined
  tipError: string | undefined
}

/**
 * The taxes of another country, or of any for a company that keeps them so, as they are printed. Nobody claims them back:
 * they are part of the cost.
 */
export function ForeignTaxes({ form, context, reading, error, tipError }: ForeignTaxesProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { read, edit } = reading
  const currency = form.currency ?? context.companyCurrency
  const country = new Intl.DisplayNames(locale, { type: 'region' }).of(context.home) ?? context.home

  const changeTax = (key: number, patch: Partial<TaxDraft>) =>
    edit('taxes', (now) => ({ taxes: now.taxes.map((tax) => (tax.key === key ? { ...tax, ...patch } : tax)) }))
  const remove = (key: number) =>
    edit('taxes', (now) => {
      const taxes = now.taxes.filter((tax) => tax.key !== key)
      return { taxes: taxes.length > 0 ? taxes : [newTax(key + 1)] }
    })

  const readTaxes = read?.taxes.value ?? []
  return (
    <fieldset className={`${page.wide} ${styles.lines}`} data-field="taxes" aria-describedby={error && 'taxes-error'}>
      <legend>{t('expenses.form.taxes.legend')}</legend>
      <p className={styles.hint}>{t('expenses.form.taxes.hint', { country })}</p>
      {form.taxes.map(({ key, label, rate, amount }, index) => {
        const number = index + 1
        const isUsed = label !== '' || rate !== '' || amount !== null
        return (
          <div key={key} className={styles.line} data-parts={3} data-of="tax">
            <TextField
              label={t('expenses.form.taxes.name', { number })}
              value={label}
              maxLength={LABEL_LENGTH}
              autoComplete="off"
              onChange={({ target }) => changeTax(key, { label: target.value })}
            />
            <TextField
              label={t('expenses.form.taxes.rate', { number })}
              inputMode="decimal"
              autoComplete="off"
              value={rate}
              onChange={({ target }) => changeTax(key, { rate: target.value })}
            />
            <AmountField
              label={t('expenses.form.taxes.amount', { number })}
              currency={currency}
              value={amount}
              onChange={(next) => changeTax(key, { amount: next })}
              onAsk={(isAsking) => reading.ask('taxes', `${key}`, isAsking)}
            />
            {(isUsed || form.taxes.length > 1) && (
              <button
                type="button"
                className={styles.remove}
                aria-label={t('expenses.form.taxes.remove', { number })}
                onClick={() => remove(key)}
              >
                <CloseIcon size={18} />
              </button>
            )}
            {parsePercent(rate) === 'finer' && (
              <p className={styles.finer}>{t('expenses.form.taxes.finer', { rate })}</p>
            )}
          </div>
        )
      })}
      <ReadMark
        name="taxes"
        reading={reading}
        value={
          read === null || readTaxes.length === 0
            ? null
            : new Intl.ListFormat(locale).format(
                readTaxes.map(({ label, amount }) => `${label} ${amountRead(read, amount, locale)}`),
              )
        }
      />
      {error && (
        <p id="taxes-error" role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <div className={styles.more}>
        {form.taxes.length < MOST_TAXES && (
          <button
            type="button"
            className={page.textButton}
            onClick={() => edit('taxes', (now) => ({ taxes: [...now.taxes, newTax(nextKey(now.taxes))] }))}
          >
            {t('expenses.form.taxes.add')}
          </button>
        )}
      </div>
      <Tip form={form} currency={currency} reading={reading} error={tipError} />
    </fieldset>
  )
}
