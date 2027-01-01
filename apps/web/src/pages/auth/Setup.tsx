import {
  type AnyCountry,
  CURRENCIES_IN_FORCE,
  currencyOf,
  isAnyCountry,
  isCountry,
  type TaxMode,
  type TimeZone,
} from '@reimbear/core'
import { useMemo, useState } from 'react'
import { api } from '../../api/client.ts'
import { useSession } from '../../api/session.tsx'
import { Button, PasswordField, RadioGroup, Select, TextField } from '../../components/index.ts'
import { chooseLanguage, type Language, useLocale, useTranslation } from '../../i18n/index.ts'
import { LanguageField } from '../../i18n/LanguageField.tsx'
import { TimeZoneField } from '../../i18n/TimeZoneField.tsx'
import { countryOfDevice, zoneOfDevice } from '../../i18n/timeZones.ts'
import { countriesIn, currenciesIn } from '../expenses/NewExpense/places.ts'
import { AuthScreen } from './AuthScreen.tsx'
import styles from './auth.module.css'
import { Form } from './Form.tsx'
import { type Refusal, refusalOf, refusalOfPassword, useRefusalText } from './refusals.ts'

const EMPTY = { token: '', companyName: '', name: '', email: '', password: '' }
type Answers = typeof EMPTY
type Field = keyof Answers | 'currency' | 'timeZone'

/** What a company says of its place. All of it is proposed from the device and shown, and nothing is taken unseen. */
type Place = {
  country: AnyCountry | null
  currency: string | null
  timeZone: TimeZone | null
  /** Asked only where we have no rules: the others start with the rates of their country. */
  taxMode: TaxMode
}

/** The field that each refusal is about. */
const FIELD_OF: Readonly<Record<string, Field>> = {
  SETUP_TOKEN_INVALID: 'token',
  CURRENCY_REQUIRED: 'currency',
  UNKNOWN_CURRENCY: 'currency',
  TIME_ZONE_REQUIRED: 'timeZone',
  UNKNOWN_TIME_ZONE: 'timeZone',
  ACCOUNT_EXISTS: 'email',
  WEAK_PASSWORD: 'password',
}

/** The field that a refusal is about, or null when it is about none. The server does not say which entry is invalid. */
function fieldOf({ code }: Refusal, { companyName, name, email }: Answers): Field | null {
  if (code !== 'INVALID_REQUEST') return FIELD_OF[code] ?? null
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return 'email'
  const isWrong = (text: string) => text.trim() === '' || text.includes('://') || [...text.trim()].length > 200
  return isWrong(companyName) ? 'companyName' : isWrong(name) ? 'name' : null
}

/** The first screen of an installation, which makes the first company and its administrator. */
export function Setup() {
  const { t, i18n } = useTranslation()
  const { refresh } = useSession()
  const refusalText = useRefusalText()
  const [answers, setAnswers] = useState(EMPTY)
  const [tried, setTried] = useState(false)
  const [sending, setSending] = useState(false)
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  const language = i18n.language as Language
  const locale = useLocale()
  const countries = useMemo(() => countriesIn(locale), [locale])
  const currencies = useMemo(() => currenciesIn(locale, CURRENCIES_IN_FORCE), [locale])
  const [place, setPlace] = useState<Place>(() => {
    const timeZone = zoneOfDevice(locale)
    const country = countryOfDevice(timeZone)
    return { country, currency: country && currencyOf(country), timeZone, taxMode: 'printed' }
  })
  const { country, currency, timeZone, taxMode } = place
  const isWithoutRules = country !== null && !isCountry(country)
  const change = (changed: Partial<Place>) => setPlace((now) => ({ ...now, ...changed }))

  /** The currency follows the country, until the person chooses one. */
  const [isCurrencyChosen, setCurrencyChosen] = useState(false)
  const changeCountry = (next: AnyCountry) =>
    change({ country: next, ...(!isCurrencyChosen && { currency: currencyOf(next) }) })

  async function send() {
    if (sending) return
    setTried(true)
    const weak = refusalOfPassword(answers.password)
    setRefusal(weak)
    if (weak || country === null || currency === null || timeZone === null) return
    if (Object.values(answers).includes('')) return
    setSending(true)
    const company = { country, currency, timeZone, ...(isWithoutRules && { taxMode }) }
    const { error } = await api.POST('/api/setup', { body: { ...answers, ...company, locale: language } })
    if (error) setRefusal(refusalOf(error))
    // The session now owes its second factor, and the guard leads to that page.
    else await refresh()
    setSending(false)
  }

  if (refusal?.code === 'ALREADY_SET_UP') {
    return (
      <AuthScreen view="done" title={t('auth.setup.done')} intro={t('auth.setup.doneIntro')}>
        {/* The guard keeps everyone here until it knows that the company exists. */}
        <Button fullWidth onClick={() => void refresh()}>
          {t('auth.goToSignIn')}
        </Button>
      </AuthScreen>
    )
  }

  const refusedField = refusal && fieldOf(refusal, answers)
  /** What the server, or the page before it, refused in a field. */
  function refused(field: Field): string | undefined {
    if (!refusal || refusedField !== field) return undefined
    if (refusal.code === 'SETUP_TOKEN_INVALID') return t('auth.setup.wrongToken')
    if (refusal.code !== 'INVALID_REQUEST') return refusalText(refusal)
    return t(field === 'email' ? 'auth.setup.emailWrong' : 'auth.setup.nameWrong')
  }
  /** What a field takes to hold one of the answers. */
  const answer = (name: keyof Answers) => ({
    value: answers[name],
    error: tried && answers[name] === '' ? t('auth.required') : refused(name),
    onChange: (event: { target: { value: string } }) => setAnswers({ ...answers, [name]: event.target.value }),
  })
  const problem = refusal && refusedField === null ? refusalText(refusal) : null

  return (
    <AuthScreen view="form" title={t('auth.setup.title')} intro={t('auth.setup.intro')}>
      <Form refusal={problem} onSubmit={() => void send()}>
        <TextField
          label={t('auth.setup.token')}
          hint={t('auth.setup.tokenHint')}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          {...answer('token')}
        />
        <fieldset className={styles.part}>
          <legend>{t('auth.setup.company')}</legend>
          <TextField label={t('auth.setup.companyName')} autoComplete="organization" {...answer('companyName')} />
          <Select
            label={t('auth.setup.country')}
            hint={t('auth.setup.countryHint')}
            value={country ?? ''}
            error={tried && country === null ? t('auth.setup.countryMissing') : undefined}
            onChange={({ target: { value } }) => isAnyCountry(value) && changeCountry(value)}
          >
            {country === null && <option value="">{t('auth.setup.chooseCountry')}</option>}
            {countries.map(({ code, name }) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </Select>
          <Select
            label={t('auth.setup.currency')}
            value={currency ?? ''}
            error={tried && currency === null ? refusalText({ code: 'CURRENCY_REQUIRED' }) : refused('currency')}
            onChange={({ target: { value } }) => {
              setCurrencyChosen(true)
              change({ currency: value })
            }}
          >
            {currency === null && <option value="">{t('auth.setup.chooseCurrency')}</option>}
            {currencies.map(({ code, name }) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </Select>
          <TimeZoneField
            label={t('timeZone.label')}
            value={timeZone}
            error={tried && timeZone === null ? refusalText({ code: 'TIME_ZONE_REQUIRED' }) : refused('timeZone')}
            onChange={(timeZone) => change({ timeZone })}
          />
          {isWithoutRules && (
            <>
              <RadioGroup
                label={t('auth.setup.taxes.question')}
                choices={[
                  { value: 'printed', label: t('auth.setup.taxes.no'), hint: t('auth.setup.taxes.noHint') },
                  { value: 'rates', label: t('auth.setup.taxes.yes'), hint: t('auth.setup.taxes.yesHint') },
                ]}
                value={taxMode}
                onChange={(taxMode) => change({ taxMode })}
              />
              <p className={styles.note}>{t('auth.setup.unknown')}</p>
            </>
          )}
          <LanguageField
            label={t('auth.setup.language')}
            value={language}
            onChange={(chosen) => void chooseLanguage(chosen)}
          />
        </fieldset>
        <fieldset className={styles.part}>
          <legend>{t('auth.setup.account')}</legend>
          <TextField label={t('auth.yourName')} autoComplete="name" {...answer('name')} />
          <TextField label={t('auth.email')} type="email" autoComplete="username" {...answer('email')} />
          <PasswordField
            label={t('auth.password')}
            hint={t('auth.passwordHint')}
            autoComplete="new-password"
            {...answer('password')}
          />
        </fieldset>
        <Button type="submit" fullWidth loading={sending}>
          {t('auth.setup.action')}
        </Button>
      </Form>
    </AuthScreen>
  )
}
