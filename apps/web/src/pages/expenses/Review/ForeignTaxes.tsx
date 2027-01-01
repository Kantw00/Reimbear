import { formatAmount } from '@reimbear/core'
import { useContext, useState } from 'react'
import { api } from '../../../api/client.ts'
import { saveFile } from '../../../api/download.ts'
import { useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { Alert, Button, EmptyState, Select, Skeleton, Spinner, Table } from '../../../components/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { CompanyCountry } from '../../../i18n/locale.ts'
import { writePercent } from '../../../i18n/percent.ts'
import listStyles from '../configure/configure.module.css'
import { type ForeignTax, taxesFile } from './foreignTaxesFile.ts'
import { type Period, periodsUntil, writePeriod } from './periods.ts'
import styles from './Review.module.css'
import { sum } from './reviewData.ts'

/** What a claim for a refund asks for: the taxes as printed of each country, apart from the VAT of the company. */
export function ForeignTaxes({ today }: { today: Date }) {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText()
  const [periods] = useState(() => periodsUntil(today))
  const [period, setPeriod] = useState(periods[0] as Period)
  const { from, to } = period
  const { data, code, loading, reload } = useApi(
    () => api.GET('/api/review/foreign-taxes', { params: { query: { from, to } } }),
    [from, to],
  )
  const home = useContext(CompanyCountry)
  const countries = new Intl.DisplayNames(locale, { type: 'region' })
  const taxes = data?.taxes ?? []
  // One table for each country and currency: amounts of two currencies have no total.
  const tables = [...Map.groupBy(taxes, ({ country, currency }) => `${country} ${currency}`)]
  const inUnion = taxes.some((tax) => tax.inUnion)
  const elsewhere = taxes.some((tax) => !tax.inUnion && (home === null || tax.country !== home))
  const atHome = home !== null && taxes.some((tax) => tax.country === home)

  const download = () => {
    const name = (key: 'country' | 'currency' | 'tax' | 'ratePercent' | 'expenses' | 'amount') =>
      t(`accounting.review.foreign.${key}`)
    const headers = [
      name('country'),
      name('currency'),
      name('tax'),
      name('ratePercent'),
      name('expenses'),
      name('amount'),
    ]
    const file = new Blob([taxesFile(taxes, headers)], { type: 'text/csv;charset=utf-8' })
    void saveFile(new Response(file), `taxes-paid-${period.id}.csv`)
  }

  function content() {
    if (data === null) {
      if (code === null) return <Loading />
      return (
        <Alert kind="danger">
          <p>{errorText(code)}</p>
          <Button variant="secondary" loading={loading} onClick={() => void reload()}>
            {t('accounting.review.retry')}
          </Button>
        </Alert>
      )
    }
    if (taxes.length === 0) {
      return (
        <EmptyState title={t('accounting.review.foreign.none')}>{t('accounting.review.foreign.noneText')}</EmptyState>
      )
    }
    return (
      <>
        {tables.map(([key, rows]) => (
          <CountryTable
            key={key}
            rows={rows}
            country={
              rows[0]?.country ? (countries.of(rows[0].country) ?? rows[0].country) : t('accounting.review.nothing')
            }
          />
        ))}
        {atHome && (
          <p className={styles.foot}>
            {t('accounting.review.foreign.atHome', { country: countries.of(home) ?? home })}
          </p>
        )}
        {inUnion && <p className={styles.foot}>{t('accounting.review.foreign.inUnion')}</p>}
        {elsewhere && (
          <p className={styles.foot}>
            {t(inUnion ? 'accounting.review.foreign.elsewhere' : 'accounting.review.foreign.onlyElsewhere')}
          </p>
        )}
        <p className={styles.foot}>{t('accounting.review.foreign.when')}</p>
      </>
    )
  }

  return (
    <div className={styles.taxes}>
      <p className={styles.intro}>{t('accounting.review.foreign.intro')}</p>
      <div className={styles.choices}>
        <Select
          label={t('accounting.review.period')}
          className={styles.choice}
          value={period.id}
          onChange={(event) => setPeriod(periods.find(({ id }) => id === event.target.value) ?? period)}
        >
          {periods.map((each) => (
            <option key={each.id} value={each.id}>
              {writePeriod(each, locale)}
            </option>
          ))}
        </Select>
        {taxes.length > 0 && (
          <Button variant="secondary" onClick={download}>
            {t('accounting.review.foreign.download')}
          </Button>
        )}
      </div>
      {content()}
    </div>
  )
}

function Loading() {
  return (
    <div className={styles.waiting}>
      <Spinner />
      <Skeleton shape="block" height="12rem" />
    </div>
  )
}

function CountryTable({ country, rows }: { country: string; rows: ForeignTax[] }) {
  const { t } = useTranslation()
  const locale = useLocale()
  const currency = rows[0]?.currency ?? 'EUR'
  return (
    <Table
      className={listStyles.list}
      caption={t('accounting.review.foreign.caption', { country, currency })}
      rows={rows}
      rowKey={({ label, rate, currencyDigits }) => `${label} ${rate} ${currencyDigits}`}
      columns={[
        {
          id: 'tax',
          header: t('accounting.review.foreign.tax'),
          cell: ({ label }) => (
            <span className={listStyles.clip} title={label}>
              {label}
            </span>
          ),
          footer: t('accounting.review.total'),
        },
        {
          id: 'rate',
          header: t('accounting.review.foreign.rate'),
          align: 'end',
          cell: ({ rate }) => (rate === null ? '' : writePercent(rate, locale)),
          footer: '',
        },
        {
          id: 'expenses',
          header: t('accounting.review.foreign.expenses'),
          align: 'end',
          cell: ({ expenses }) => expenses,
          footer: '',
        },
        {
          id: 'amount',
          header: t('accounting.review.foreign.amount'),
          align: 'end',
          cell: ({ amount }) => formatAmount(amount, currency, locale),
          footer: formatAmount(sum(rows.map(({ amount }) => amount)), currency, locale),
        },
      ]}
    />
  )
}
