import { COUNTRY_CODES, type Country, isCountry, type RegionalLocale } from '@reimbear/core'
import { useMemo, useState } from 'react'
import { api } from '../../api/client.ts'
import { useSession } from '../../api/session.tsx'
import { Button, PasswordField, Select, TextField } from '../../components/index.ts'
import { chooseLanguage, type Language, useLocale, useTranslation } from '../../i18n/index.ts'
import { LanguageField } from '../../i18n/LanguageField.tsx'
import { AuthScreen } from './AuthScreen.tsx'
import styles from './auth.module.css'
import { Form } from './Form.tsx'
import { type Refusal, refusalOf, refusalOfPassword, useRefusalText } from './refusals.ts'

/** The country of the browser's language, as in `fr-CH`, when it is one of ours. */
function countryOfBrowser(): Country | '' {
  const { region } = new Intl.Locale(navigator.language)
  return isCountry(region) ? region : ''
}

/** The countries under their names in a language, in the order of that language. */
function countriesIn(locale: RegionalLocale): { code: Country; name: string }[] {
  const names = new Intl.DisplayNames(locale, { type: 'region' })
  const { compare } = new Intl.Collator(locale)
  return COUNTRY_CODES.map((code) => ({ code, name: names.of(code) ?? code })).sort((a, b) => compare(a.name, b.name))
}

const EMPTY = { token: '', companyName: '', name: '', email: '', password: '' }

/** The first screen of an installation, which makes the first company and its administrator. */
export function Setup() {
  const { t, i18n } = useTranslation()
  const { refresh } = useSession()
  const refusalText = useRefusalText()
  const [answers, setAnswers] = useState(EMPTY)
  const [country, setCountry] = useState(countryOfBrowser)
  const [tried, setTried] = useState(false)
  const [sending, setSending] = useState(false)
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  const language = i18n.language as Language
  const locale = useLocale()
  const countries = useMemo(() => countriesIn(locale), [locale])

  async function send() {
    if (sending) return
    setTried(true)
    const weak = refusalOfPassword(answers.password)
    setRefusal(weak)
    if (weak || country === '' || Object.values(answers).includes('')) return
    setSending(true)
    const { error } = await api.POST('/api/setup', { body: { ...answers, country, locale: language } })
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

  const isWeak = refusal?.code === 'WEAK_PASSWORD'
  const missing = (value: string) => (tried && value === '' ? t('auth.required') : undefined)
  /** What a field takes to hold one of the answers. */
  const answer = (name: keyof typeof EMPTY) => ({
    value: answers[name],
    error: missing(answers[name]),
    onChange: (event: { target: { value: string } }) => setAnswers({ ...answers, [name]: event.target.value }),
  })

  let problem: string | null = null
  if (refusal?.code === 'SETUP_TOKEN_INVALID') problem = t('auth.setup.wrongToken')
  else if (refusal && !isWeak) problem = refusalText(refusal)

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
            value={country}
            error={tried && country === '' ? t('auth.setup.countryMissing') : undefined}
            onChange={({ target: { value } }) => setCountry(isCountry(value) ? value : '')}
          >
            {country === '' && <option value="">{t('auth.setup.chooseCountry')}</option>}
            {countries.map(({ code, name }) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </Select>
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
            error={missing(answers.password) ?? (isWeak ? refusalText(refusal) : undefined)}
          />
        </fieldset>
        <Button type="submit" fullWidth loading={sending}>
          {t('auth.setup.action')}
        </Button>
      </Form>
    </AuthScreen>
  )
}
