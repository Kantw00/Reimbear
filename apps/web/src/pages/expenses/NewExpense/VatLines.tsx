import type { paths } from '@reimbear/api-types'
import { formatAmount, formatNumber } from '@reimbear/core'
import { useState } from 'react'
import { Select, TextField } from '../../../components/index.ts'
import { AmountField } from '../../../expenses/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { writePercent } from '../../../i18n/percent.ts'
import { CloseIcon } from '../../../icons/index.ts'
import { type Form, type FormContext, type LineDraft, linesOf, newLine, nextKey, parsePercent } from './form.ts'
import styles from './Lines.module.css'
import page from './NewExpense.module.css'
import { ReadMark } from './ReadMark.tsx'
import { amountRead } from './readingFields.ts'
import { Tip } from './Tip.tsx'
import type { ReadFields } from './useReadFields.ts'

export type VatRates = paths['/api/vat-rates']['get']['responses'][200]['content']['application/json']

/** As many as the server takes. */
const MOST_LINES = 10
const OTHER = 'other'

type VatLinesProps = {
  form: Form
  context: FormContext
  /** Those of the day, or null while they are on their way. */
  rates: VatRates | null
  reading: ReadFields
  error: string | undefined
  tipError: string | undefined
}

/** The VAT of a purchase in the country of the company, by rate. The last rate takes what the others leave. */
export function VatLines({ form, context, rates, reading, error, tipError }: VatLinesProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { read, edit } = reading
  const currency = form.currency ?? context.companyCurrency
  const lines = linesOf(form, context.standardRate)
  const isAlone = lines.length === 1
  const offered = [
    ...new Set([
      ...(rates?.country ? [rates.country.standard, ...rates.country.reduced] : []),
      ...(rates?.own.map(({ rate }) => rate) ?? []),
    ]),
  ].filter((rate) => rate !== 0)
  const nameOf = (rate: number) => {
    const own = rates?.own.find((one) => one.rate === rate)
    return own ? `${writePercent(rate, locale)}, ${own.label}` : writePercent(rate, locale)
  }

  const changeLine = (key: number, patch: Partial<LineDraft>) =>
    edit('taxes', (now) => ({ lines: now.lines.map((line) => (line.key === key ? { ...line, ...patch } : line)) }))
  const add = () =>
    edit('taxes', (now) => {
      const last = now.lines.length - 1
      const kept = now.lines.map((line, index) =>
        // The one that took the rest needs an amount of its own from here on, and a proposed rate stays.
        index === last ? { ...line, rate: line.rate ?? (last === 0 ? context.standardRate : null), gross: null } : line,
      )
      return { lines: [...kept, newLine(nextKey(now.lines))] }
    })
  const remove = (key: number) => edit('taxes', (now) => ({ lines: now.lines.filter((line) => line.key !== key) }))

  const readTaxes = read?.taxes.value ?? []

  return (
    <fieldset className={`${page.wide} ${styles.lines}`} data-field="lines" aria-describedby={error && 'vat-error'}>
      <legend>{t('expenses.form.vat.legend')}</legend>
      {lines.map(({ key, rate, gross, vat, isLast }, index) => {
        const number = index + 1
        return (
          <div key={key} className={styles.line} data-parts={isAlone ? 2 : 3}>
            <Rate
              number={number}
              rate={rate}
              offered={offered}
              nameOf={nameOf}
              onRate={(next) => changeLine(key, { rate: next, vat: 'calculated' })}
            />
            {!isAlone &&
              (isLast ? (
                <div className={styles.rest}>
                  <span>{t('expenses.form.vat.rest')}</span>
                  <strong>{gross === null ? '…' : formatAmount(gross, currency, locale)}</strong>
                </div>
              ) : (
                <AmountField
                  label={t('expenses.form.vat.gross', { number })}
                  currency={currency}
                  value={gross}
                  onChange={(next) => changeLine(key, { gross: next, vat: 'calculated' })}
                  onAsk={(isAsking) => reading.ask('lines', `${key} gross`, isAsking)}
                />
              ))}
            <AmountField
              label={t('expenses.form.vat.vat', { number })}
              currency={currency}
              value={gross === null || rate === null ? null : vat}
              onChange={(next) => changeLine(key, { vat: next })}
              onAsk={(isAsking) => reading.ask('lines', `${key} vat`, isAsking)}
              // An empty field goes back to what the rate gives.
              onBlur={() => vat === null && changeLine(key, { vat: 'calculated' })}
            />
            {!isAlone && (
              <button
                type="button"
                className={styles.remove}
                aria-label={t('expenses.form.vat.remove', { number })}
                onClick={() => remove(key)}
              >
                <CloseIcon size={18} />
              </button>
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
        <p id="vat-error" role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <div className={styles.more}>
        {lines.length < MOST_LINES && (
          <button type="button" className={page.textButton} onClick={add}>
            {t('expenses.form.vat.add')}
          </button>
        )}
      </div>
      <Tip form={form} currency={currency} reading={reading} error={tipError} />
    </fieldset>
  )
}

type RateProps = {
  number: number
  rate: number | null
  offered: readonly number[]
  nameOf: (rate: number) => string
  onRate: (rate: LineDraft['rate']) => void
}

/** One of the rates of the country, or another one that is printed on the receipt. */
function Rate({ number, rate, offered, nameOf, onRate }: RateProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  /** The other rate as it is typed, or null while one of the list is chosen. */
  const [typed, setTyped] = useState<string | null>(null)
  /** What cannot be read is said once the person leaves the field, not while they type. */
  const [isLeft, setLeft] = useState(false)
  const percent = typed === null || typed.trim() === '' ? 0 : parsePercent(typed)
  const problem = percent === null ? 'unclear' : percent === 'finer' ? 'finer' : null
  const listed = rate === null || rate === 0 || offered.includes(rate) ? offered : [...offered, rate]
  return (
    <div className={styles.rate}>
      <Select
        label={t('expenses.form.vat.rate', { number })}
        value={typed === null ? (rate ?? '') : OTHER}
        onChange={({ target }) => {
          setTyped(target.value === OTHER ? '' : null)
          onRate(target.value === OTHER ? 'unclear' : target.value === '' ? null : Number(target.value))
        }}
      >
        <option value="">{t('expenses.form.vat.choose')}</option>
        {listed.map((one) => (
          <option key={one} value={one}>
            {nameOf(one)}
          </option>
        ))}
        <option value="0">{t('expenses.form.vat.none')}</option>
        <option value={OTHER}>{t('expenses.form.vat.other')}</option>
      </Select>
      {typed !== null && (
        <TextField
          label={t('expenses.form.vat.otherRate', { number })}
          inputMode="decimal"
          autoComplete="off"
          value={typed}
          error={
            isLeft && problem ? t(`expenses.form.vat.${problem}`, { example: formatNumber(8.25, locale) }) : undefined
          }
          onBlur={() => setLeft(true)}
          onChange={({ target }) => {
            setTyped(target.value)
            setLeft(false)
            const percent = parsePercent(target.value)
            onRate(typeof percent === 'number' ? percent : 'unclear')
          }}
        />
      )}
    </div>
  )
}
