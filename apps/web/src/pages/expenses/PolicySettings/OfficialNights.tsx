import { convert, minorDigits } from '@reimbear/core'
import { useId, useState } from 'react'
import { useNavigate } from 'react-router'
import { api } from '../../../api/client.ts'
import { useCompany } from '../../../api/company.tsx'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { Alert, Button, Skeleton } from '../../../components/index.ts'
import { writeLimit } from '../../../expenses/limits.ts'
import { writeDay } from '../../../i18n/days.ts'
import { type Language, useLocale, useTranslation } from '../../../i18n/index.ts'
import { ConfigurePage } from '../configure/ConfigurePage.tsx'
import { Paper } from '../Mileage/Paper.tsx'
import type { Taken } from './HotelPlaces.tsx'
import styles from './OfficialNights.module.css'
import { BackLink } from './Parts.tsx'
import { gapAmount, type HotelPlace, type OfficialList } from './policyTypes.ts'
import { useAskForSheet } from './sheetStore.ts'

/** Cities that many people know the prices of, by their number: Geneva, Paris, London, New York and Tokyo. */
const SHOWN = [2660646, 2988507, 2643743, 5128581, 1850147]
/** The one that the warning takes as its example, where a company has an amount for it. */
const PARIS = 2988507

/** What the official list is, before anything of it is taken over. */
export function OfficialNights() {
  const { t, i18n } = useTranslation()
  const language = i18n.language as Language
  const errorText = useErrorText('policy')
  useAskForSheet()
  const places = useApi(() => api.GET('/api/policy/places'), [])
  const list = useApi(() => api.GET('/api/policy/official-nights', { params: { query: { language } } }), [language])
  return (
    <ConfigurePage
      title={t('policySettings.official.title')}
      intro={t('policySettings.official.intro')}
      asked={[places]}
    >
      <BackLink to={EXPENSE_PATHS.policyPlaces}>{t('policySettings.places.title')}</BackLink>
      {list.code === 'RATE_UNKNOWN' ? (
        <Alert kind="warning">{t('policySettings.official.noRate')}</Alert>
      ) : (
        list.code !== null && (
          <Alert kind="danger">
            <p>{errorText(list.code)}</p>
            <Button variant="secondary" onClick={() => void list.reload()}>
              {t('configure.parts.retry')}
            </Button>
          </Alert>
        )
      )}
      {list.data && places.data ? (
        <Offer list={list.data} places={places.data.places} onChanged={list.reload} />
      ) : (
        list.code === null && <Skeleton lines={8} height="2rem" />
      )}
    </ConfigurePage>
  )
}

type OfferProps = {
  list: OfficialList
  places: HotelPlace[]
  /** Reads the list again, after its rate moved. */
  onChanged: () => Promise<void>
}

function Offer({ list, places, onChanged }: OfferProps) {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const locale = useLocale()
  const errorText = useErrorText('policy')
  const company = useCompany().current?.name ?? ''
  const group = useId()
  const [isAll, setAll] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [isTaking, setTaking] = useState(false)
  const { currency, nights, rate } = list
  const write = (amount: number) => writeLimit(amount, currency, locale)
  const own = places.filter(({ country }) => country !== null).length
  const replaced = nights.filter(({ amount, current }) => current !== null && current !== amount).length
  const free = nights.filter(({ isCovered }) => !isCovered).length
  const added = nights.filter(({ current }) => current === null).length
  const isNothingLeft = (isAll ? added + replaced : free) === 0
  const paris = nights.find(({ cityId }) => cityId === PARIS)

  async function take() {
    setRefusal(null)
    setTaking(true)
    const mode = isAll ? 'replace' : 'add'
    const body = { mode, language: i18n.language as Language, rate: rate.rate } as const
    const { data, error } = await api.POST('/api/policy/official-nights', { body })
    if (error) {
      const code = codeOf(error)
      if (code === 'CHANGED_MEANWHILE') await onChanged()
      setTaking(false)
      return setRefusal(code === 'CHANGED_MEANWHILE' ? t('policySettings.official.rateMoved') : errorText(code))
    }
    setTaking(false)
    const state: Taken | null = data.taken.length > 0 ? data : null
    await navigate(EXPENSE_PATHS.policyPlaces, { state })
  }

  return (
    <div className={styles.official}>
      <div className={styles.words}>
        <Alert kind="info" title={t('policySettings.official.warning')}>
          <p>
            {t('policySettings.official.warningText')}
            {paris?.current != null &&
              ` ${t('policySettings.official.compared', {
                city: paris.city,
                official: write(paris.amount),
                own: write(paris.current),
              })}`}
          </p>
        </Alert>
        <fieldset className={styles.choice}>
          <legend>{t('policySettings.official.what')}</legend>
          <label>
            <input type="radio" name={group} checked={!isAll} onChange={() => setAll(false)} />
            <span>
              <strong>{t('policySettings.official.onlyFree', { company })}</strong>
              <span>
                {own > 0
                  ? t('policySettings.official.onlyFreeText', { count: own })
                  : t('policySettings.official.onlyFreeNone')}
              </span>
            </span>
          </label>
          <label>
            <input type="radio" name={group} checked={isAll} onChange={() => setAll(true)} />
            <span>
              <strong>{t('policySettings.official.all')}</strong>
              <span>
                {t('policySettings.official.allText')}{' '}
                {replaced > 0 && t('policySettings.official.allReplaces', { count: replaced })}
              </span>
            </span>
          </label>
        </fieldset>
        {refusal && <Alert kind="warning">{refusal}</Alert>}
        {isNothingLeft && <p>{t('policySettings.official.nothingLeft')}</p>}
        <div className={styles.buttons}>
          <Button loading={isTaking} disabled={isNothingLeft} onClick={() => void take()}>
            {t('policySettings.official.take')}
          </Button>
          <Button variant="secondary" onClick={() => void navigate(EXPENSE_PATHS.policyPlaces)}>
            {t('configure.parts.cancel')}
          </Button>
        </div>
      </div>
      <div className={styles.slip}>
        <Paper>
          <Slip list={list} />
        </Paper>
      </div>
    </div>
  )
}

function Slip({ list: { source, currency, rate, nights } }: { list: OfficialList }) {
  const { t } = useTranslation()
  const locale = useLocale()
  const isConverted = currency !== 'EUR'
  const sample = SHOWN.flatMap((id) => nights.find(({ cityId }) => cityId === id) ?? [])
  const inRegion = (name: string) => nights.filter(({ region }) => region === name).length
  const countries = nights.filter(({ cityId }) => cityId === null).length
  const regions = inRegion('paris-region') + inRegion('canary-islands')
  const unit = 10 ** minorDigits(currency)
  const hundred = Math.round(convert(10_000, 'EUR', currency, rate.rate) / unit) * unit
  return (
    <>
      <h2>{t('policySettings.official.slip', { year: (source.validFrom ?? source.date).slice(0, 4) })}</h2>
      <p className={styles.from}>
        <a href={source.url} target="_blank" rel="noreferrer">
          {t('policySettings.official.letter', { day: writeDay(source.date, locale) })}
        </a>
      </p>
      <table>
        <caption>{t('policySettings.official.sample', { count: nights.length })}</caption>
        <thead>
          <tr>
            <th scope="col">{t('policySettings.meals.place')}</th>
            <th scope="col">EUR</th>
            {isConverted && <th scope="col">{t('policySettings.official.about', { currency })}</th>}
          </tr>
        </thead>
        <tbody>
          {sample.map(({ city, cityId, euros, amount }) => (
            <tr key={cityId}>
              <th scope="row">{city}</th>
              <td>{gapAmount(euros, 'EUR', locale)}</td>
              {isConverted && <td>{gapAmount(amount, currency, locale)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      <p className={styles.count}>
        {t('policySettings.official.count', { countries, cities: nights.length - countries - regions })}
      </p>
      <p className={styles.from}>
        {t('policySettings.official.regions', {
          paris: inRegion('paris-region'),
          canaries: inRegion('canary-islands'),
        })}{' '}
        {t('policySettings.official.missing')}
      </p>
      {isConverted && (
        <p className={styles.from}>
          {t('policySettings.official.rate', {
            euros: writeLimit(10_000, 'EUR', locale),
            amount: writeLimit(hundred, currency, locale),
            day: writeDay(rate.day, locale),
          })}
        </p>
      )}
    </>
  )
}
