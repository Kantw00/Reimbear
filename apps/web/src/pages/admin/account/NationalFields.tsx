import { type AccountType, accountTypesOf, bankCodeOf } from '@reimbear/payments'
import { Select, TextField } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './BankAccount.module.css'
import { NATIONAL_COUNTRIES, type NationalField, type TypedNational, wrongFields } from './national.ts'
import { useCountryNames } from './useCountryNames.ts'

type NationalFieldsProps = {
  value: TypedNational
  /** Whether the person wanted to go on. Before that, a number that is only unfinished is not wrong. */
  asked: boolean
  onChange: (value: TypedNational) => void
}

/** The numbers of an account without an IBAN, with the names that people know in the country of the bank. */
export function NationalFields({ value, asked, onChange }: NationalFieldsProps) {
  const { t } = useTranslation()
  const { countries } = useCountryNames()
  const { country } = value
  const { kind, isNeeded, account } = bankCodeOf(country)
  const types = accountTypesOf(country)
  const { accountType, ...others } = value
  const wrong = asked ? wrongFields(value) : []
  const error = (field: NationalField, text: string) => (wrong.includes(field) ? text : undefined)

  const field = (name: Exclude<keyof TypedNational, 'country' | 'accountType'>) => ({
    name,
    autoComplete: 'off',
    spellCheck: false,
    value: value[name],
    onChange: (event: { target: { value: string } }) => onChange({ ...value, [name]: event.target.value }),
  })

  function wrongNumber(): string {
    if (value.accountNumber.trim() === '') return t('notices.bank.national.missing')
    const { least, most } = account
    return t(`notices.bank.national.${least === most ? 'exactly' : 'atMost'}`, { most })
  }

  return (
    <>
      <Select
        label={t('notices.bank.national.country')}
        name="bankCountry"
        value={country}
        error={error('country', t('notices.bank.national.countryMissing'))}
        // A code or a kind means nothing in another country.
        onChange={(event) => onChange({ ...others, country: event.target.value, bankCode: '', branchCode: '' })}
      >
        {country === '' && <option value="">{t('expenses.form.chooseCountry')}</option>}
        {countries
          .filter(({ code }) => NATIONAL_COUNTRIES.has(code))
          .map(({ code, name }) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
      </Select>
      {country !== '' && (
        <>
          <TextField
            label={t('notices.bank.national.bankName')}
            {...field('bankName')}
            maxLength={70}
            error={error('bank-name', t('notices.bank.national.bankMissing'))}
          />
          <div className={styles.codes}>
            <TextField
              label={t(`notices.bank.national.bankCode.${kind}`)}
              {...field('bankCode')}
              className={styles.numbers}
              maxLength={60}
              optional={!isNeeded}
              hint={isNeeded ? undefined : t('notices.bank.national.bankCodeHint')}
              error={error('bank-code', t(`notices.bank.national.wrong.${kind}`))}
            />
            {(kind === 'institution-transit' || kind === 'bank-branch') && (
              <TextField
                label={t(`notices.bank.national.branchCode.${kind}`)}
                {...field('branchCode')}
                className={styles.numbers}
                maxLength={60}
                error={error('branch-code', t(`notices.bank.national.wrongBranch.${kind}`))}
              />
            )}
          </div>
          <TextField
            label={t('notices.bank.national.accountNumber')}
            {...field('accountNumber')}
            className={styles.numbers}
            maxLength={60}
            error={error('account-number', wrongNumber())}
          />
          <TextField
            label={t('notices.bank.national.again')}
            {...field('again')}
            className={styles.numbers}
            maxLength={60}
            hint={t('notices.bank.national.againHint')}
            error={error('again', t('notices.bank.national.different'))}
          />
          {types.length > 0 && (
            <Select
              label={t('notices.bank.national.accountType')}
              name="accountType"
              value={accountType ?? ''}
              error={error('account-type', t('notices.bank.national.typeMissing'))}
              onChange={(event) => onChange({ ...others, accountType: event.target.value as AccountType })}
            >
              {accountType === undefined && <option value="">{t('notices.bank.national.chooseType')}</option>}
              {types.map((type) => (
                <option key={type} value={type}>
                  {t(`notices.bank.national.types.${type}`)}
                </option>
              ))}
            </Select>
          )}
        </>
      )}
    </>
  )
}

/** The name of the control of each field, to lead a person to the first one that is not right. */
export const CONTROL_OF: Readonly<Record<NationalField, string>> = {
  country: 'bankCountry',
  'bank-name': 'bankName',
  'bank-code': 'bankCode',
  'branch-code': 'branchCode',
  'account-number': 'accountNumber',
  again: 'again',
  'account-type': 'accountType',
}
