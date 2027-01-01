import { currencyOf } from '@reimbear/core'
import { type ReactNode, useMemo, useState } from 'react'
import { Select, TextField } from '../../../components/index.ts'
import { AmountField, DateField } from '../../../expenses/index.ts'
import { writeDay } from '../../../i18n/days.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { useMinWidth } from '../../../layouts/AppShell/useIsWide.ts'
import { Converted } from './Converted.tsx'
import { Dropped } from './Dropped.tsx'
import { type FormContext, isOtherScript, MERCHANT_LENGTH, problemsOf } from './form.ts'
import styles from './NewExpense.module.css'
import { countriesIn, currenciesIn } from './places.ts'
import { ReadMark, WasRead } from './ReadMark.tsx'
import { amountRead } from './readingFields.ts'
import type { Draft } from './useDraft.ts'
import type { FormLists } from './useFormLists.ts'
import type { ReadFields } from './useReadFields.ts'
import type { ErrorOf } from './useSending.ts'

type PaidFieldsProps = {
  draft: Draft
  context: FormContext
  reading: ReadFields
  recent: FormLists['recent']
  error: ErrorOf
  /** With a policy, the amount and its currency stand side by side on a phone too: what it says follows at once. */
  hasPolicy: boolean
  /** What the policy asks, before the amount. */
  facts: ReactNode
  /** What the policy says of the amount, right under it. */
  answer: ReactNode
}

/** Where, when and how much: what every receipt says. */
export function PaidFields({ draft, context, reading, recent, error, hasPolicy, facts, answer }: PaidFieldsProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { form, expense, change } = draft
  const { read, edit } = reading
  const countries = useMemo(() => countriesIn(locale), [locale])
  const currencies = useMemo(() => currenciesIn(locale), [locale])
  const { home, companyCurrency, latestDay } = context
  // While the year is typed it starts with zeros, which is only wrong once the person goes on.
  const [isDateLeft, setDateLeft] = useState(false)
  const isYearUnclear = isDateLeft && problemsOf(form, context).spentOn === 'yearUnclear'
  const currency = form.currency ?? companyCurrency
  // Side by side on a phone, there is room for the code of the currency, and not for its name.
  const isShort = !useMinWidth('30rem') && hasPolicy
  const nameIn = (list: typeof countries, code: string) => list.find((one) => one.code === code)?.name ?? code

  /** The currency follows the country, unless the person has chosen another one. */
  const changeCountry = (next: string | null) =>
    edit('country', (now) => {
      const followed = now.country === null || now.currency === null || now.currency === currencyOf(now.country)
      return { country: next, ...(followed && next !== null && { currency: currencyOf(next) ?? now.currency }) }
    })

  return (
    <>
      <div className={styles.wide} data-field="merchant">
        <TextField
          label={t('expenses.form.merchant')}
          value={form.merchant}
          maxLength={MERCHANT_LENGTH}
          autoComplete="off"
          onChange={({ target }) => edit('merchant', () => ({ merchant: target.value }))}
          error={error('merchant')}
        />
        <ReadMark
          name="merchant"
          reading={reading}
          value={read?.merchant.value ?? null}
          lang={read?.language ?? null}
        />
      </div>
      {isOtherScript(form.merchant) && (
        <div className={styles.wide} data-field="merchantLatin">
          <TextField
            label={t('expenses.form.latin')}
            hint={t('expenses.form.latinHint')}
            optional
            value={form.merchantLatin}
            maxLength={MERCHANT_LENGTH}
            autoComplete="off"
            onChange={({ target }) => edit('merchantLatin', () => ({ merchantLatin: target.value }))}
            error={error('merchantLatin')}
          />
          {reading.compared && (
            <WasRead field={reading.compared.merchantLatin} value={read?.merchantLatin ?? null} lang={null} />
          )}
        </div>
      )}
      <div data-field="spentOn">
        <DateField
          label={t('expenses.form.date')}
          value={form.spentOn}
          max={latestDay}
          onChange={(spentOn) => {
            setDateLeft(false)
            edit('date', () => ({ spentOn }))
          }}
          onBlur={() => setDateLeft(true)}
          error={error('spentOn') ?? (isYearUnclear ? t('expenses.form.problems.yearUnclear') : undefined)}
        />
        {(read?.datePrinted ?? expense?.datePrinted) && (
          <p className={styles.under}>
            {t('expenses.form.read.printed')} {read?.datePrinted ?? expense?.datePrinted}
          </p>
        )}
        <ReadMark name="date" reading={reading} value={read?.date.value ? writeDay(read.date.value, locale) : null} />
      </div>
      <div data-field="country">
        <Select
          label={t('expenses.form.country')}
          value={form.country ?? ''}
          onChange={({ target }) => changeCountry(target.value || null)}
          error={error('country')}
        >
          {form.country === null && <option value="">{t('expenses.form.chooseCountry')}</option>}
          <Recent codes={[home, ...recent.map(({ country }) => country)]} name={(code) => nameIn(countries, code)} />
          <optgroup label={t('expenses.form.allCountries')}>
            {countries.map(({ code, name }) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </optgroup>
        </Select>
        <ReadMark
          name="country"
          reading={reading}
          value={read?.country.value ? nameIn(countries, read.country.value) : null}
        />
      </div>
      <Dropped dropped={draft.dropped} companyCurrency={companyCurrency} />
      {facts}
      <div className={styles.paid} data-beside={hasPolicy || undefined}>
        <div data-field="amount">
          <AmountField
            label={t('expenses.form.amount')}
            currency={currency}
            value={form.amount}
            onChange={(amount) => edit('total', () => ({ amount }))}
            onAsk={(isAsking) => reading.ask('amount', 'total', isAsking)}
            error={error('amount')}
          />
          <ReadMark
            name="total"
            reading={reading}
            value={read && read.total.value !== null ? amountRead(read, read.total.value, locale) : null}
          />
        </div>
        <div data-field="currency">
          <Select
            label={t('expenses.form.currency')}
            value={form.currency ?? ''}
            onChange={({ target }) => edit('currency', () => ({ currency: target.value || null }))}
            error={error('currency')}
          >
            {form.currency === null && <option value="">{t('expenses.form.chooseCurrency')}</option>}
            {form.currency !== null && isShort && (
              <option value={form.currency} hidden>
                {form.currency}
              </option>
            )}
            <Recent
              codes={[companyCurrency, ...recent.map(({ currency }) => currency)]}
              name={(code) => nameIn(currencies, code)}
            />
            <optgroup label={t('expenses.form.allCurrencies')}>
              {currencies.map(({ code, name }) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </optgroup>
          </Select>
          <ReadMark name="currency" reading={reading} value={read?.currency.value ?? null} />
        </div>
      </div>
      {form.currency !== null && form.currency !== companyCurrency && (
        <Converted
          form={form}
          paidIn={form.currency}
          expense={expense}
          companyCurrency={companyCurrency}
          change={change}
          error={error('companyAmount')}
        />
      )}
      {answer}
    </>
  )
}

/** Those of the last expenses, before a long list. */
function Recent({ codes, name }: { codes: readonly (string | null)[]; name: (code: string) => string }) {
  const { t } = useTranslation()
  const known = [...new Set(codes.filter((code) => code !== null))].slice(0, 6)
  return (
    <optgroup label={t('expenses.form.recent')}>
      {known.map((code) => (
        <option key={code} value={code}>
          {name(code)}
        </option>
      ))}
    </optgroup>
  )
}
