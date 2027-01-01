import { isCountry } from '@reimbear/core'
import { accountEnd } from '@reimbear/payments'
import { type FormEvent, useRef, useState } from 'react'
import { keepForReturn } from '../../../api/after-sign-in.ts'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { PATHS } from '../../../app/paths.ts'
import { Alert, Button, Select, TextField, useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { TextButton } from '../../expenses/Exports/TextButton.tsx'
import { DRAFT, type Draft, requestOf, type Typed } from './address.ts'
import styles from './BankAccount.module.css'
import { IbanField } from './IbanField.tsx'
import { bareIban, checkIban, groupIban, isUsable } from './iban-check.ts'
import { CONTROL_OF, NationalFields } from './NationalFields.tsx'
import { emptyNational, wrongFields } from './national.ts'
import { PaymentSlip } from './PaymentSlip.tsx'
import { ProofDialog } from './ProofDialog.tsx'
import { useCountryNames } from './useCountryNames.ts'
import { useProof } from './useProof.ts'
import { WhoSeesIt } from './WhoSeesIt.tsx'

type EnterAccountProps = {
  start: Typed
  /** The person has signed in once more, and finds here what they typed before, without the IBAN. */
  isBack: boolean
  owner: { userId: string; companyId: string }
  /** The name of the company, which pays. */
  company: string
  /** That of the company, where most accounts are. */
  country: string
  /** The currency of the file for the bank, or null where the company pays from a list. */
  fileCurrency: string | null
  onSaved: () => Promise<void>
  /** For someone who has an account already, and can leave it as it is. */
  onCancel?: (() => void) | undefined
}

type AddressField = Exclude<keyof Typed['address'], 'country'>

/** The form for an account. What the bank receives stands beside it, and the password is asked at the end. */
export function EnterAccount({
  start,
  isBack,
  owner,
  company,
  country,
  fileCurrency,
  onSaved,
  onCancel,
}: EnterAccountProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const toast = useToast()
  const { countries } = useCountryNames()
  const [account, setAccount] = useState(start)
  const [asked, setAsked] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const { name, iban, national, address } = account
  const check = checkIban(iban, fileCurrency)
  const [wrongNumber] = national === null ? [] : wrongFields(national)

  const isMissing = {
    name: name.trim() === '',
    street: address.street.trim() === '',
    // Not every country has postcodes, but those that we have rules for do.
    postCode: address.postCode.trim() === '' && isCountry(address.country),
    town: address.town.trim() === '',
  }
  const missing = (field: keyof typeof isMissing) =>
    asked && isMissing[field] ? t(`notices.bank.missing.${field}`) : undefined

  async function send(password?: string): Promise<string | null> {
    const { error } = await api.PUT('/api/bank-account', { body: requestOf(account, password) })
    if (error) return codeOf(error)
    toast.show({ kind: 'success', message: t('notices.bank.saved') })
    await onSaved()
    return null
  }
  const proof = useProof(send)

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    setAsked(true)
    const wrong = isMissing.name
      ? 'name'
      : wrongNumber !== undefined
        ? CONTROL_OF[wrongNumber]
        : national === null && !isUsable(check)
          ? 'iban'
          : (['street', 'postCode', 'town'] as const).find((field) => isMissing[field])
    if (wrong === undefined) void proof.start()
    else form.current?.querySelector<HTMLElement>(`[name="${wrong}"]`)?.focus()
  }

  const addressField = (field: AddressField, label: string, autoComplete: string) => ({
    label,
    name: field,
    autoComplete,
    value: address[field],
    onChange: (event: { target: { value: string } }) =>
      setAccount({ ...account, address: { ...address, [field]: event.target.value } }),
  })

  return (
    <>
      <div className={styles.columns}>
        <form ref={form} className={styles.form} onSubmit={onSubmit} noValidate>
          {isBack && <Alert>{t(national ? 'notices.bank.national.typeAgain' : 'notices.bank.typeAgain')}</Alert>}
          <TextField
            label={t('notices.bank.name')}
            name="name"
            autoComplete="name"
            maxLength={200}
            value={name}
            error={missing('name')}
            onChange={(event) => setAccount({ ...account, name: event.target.value })}
          />
          {national === null ? (
            <IbanField
              value={iban}
              check={check}
              asked={asked}
              company={company}
              onChange={(next) => setAccount({ ...account, iban: next })}
            />
          ) : (
            <NationalFields
              value={national}
              asked={asked}
              onChange={(next) => setAccount({ ...account, national: next })}
            />
          )}
          <div>
            <TextButton
              onClick={() => {
                setAsked(false)
                setAccount({ ...account, national: national === null ? emptyNational(country) : null })
              }}
            >
              {t(`notices.bank.national.${national === null ? 'without' : 'with'}`)}
            </TextButton>
          </div>
          <fieldset className={styles.address}>
            <legend>{t('notices.bank.address')}</legend>
            <p className={styles.quiet}>{t('notices.bank.addressWhy')}</p>
            <div className={styles.street}>
              <TextField {...addressField('street', t('notices.bank.street'), 'off')} error={missing('street')} />
              <TextField {...addressField('buildingNumber', t('notices.bank.number'), 'off')} optional />
            </div>
            <div className={styles.town} data-optional={!isCountry(address.country) || undefined}>
              <TextField
                {...addressField('postCode', t('notices.bank.postCode'), 'postal-code')}
                optional={!isCountry(address.country)}
                error={missing('postCode')}
              />
              <TextField {...addressField('town', t('notices.bank.town'), 'address-level2')} error={missing('town')} />
            </div>
            <Select
              label={t('notices.bank.country')}
              value={address.country}
              autoComplete="country"
              onChange={(event) => setAccount({ ...account, address: { ...address, country: event.target.value } })}
            >
              {countries.map((country) => (
                <option key={country.code} value={country.code}>
                  {country.name}
                </option>
              ))}
            </Select>
          </fieldset>
          {proof.code !== null && <Alert kind="danger">{errorText(proof.code)}</Alert>}
          <div className={styles.actions}>
            <Button type="submit" loading={proof.sending}>
              {t('notices.bank.save')}
            </Button>
            {onCancel && (
              <Button variant="quiet" onClick={onCancel}>
                {t('notices.bank.keep')}
              </Button>
            )}
          </div>
        </form>
        <div className={styles.aside}>
          {/* An IBAN that is refused never gets as far as the bank. */}
          <PaymentSlip
            name={name}
            iban={check.state === 'typing' || isUsable(check) ? groupIban(iban) : ''}
            national={national}
            address={address}
            from={company}
          />
          <WhoSeesIt isWhole={national !== null} />
        </div>
      </div>
      <ProofDialog
        {...proof.dialog}
        description={t('notices.bank.proof.text', {
          end: accountEnd(national === null ? { iban: bareIban(iban) } : { national }),
        })}
        action={t('notices.bank.save')}
        returnTo={PATHS.account}
        onLeave={() =>
          keepForReturn(DRAFT, owner, {
            ...{ name, address },
            ...(national !== null && { bankCountry: national.country }),
          } satisfies Draft)
        }
      />
    </>
  )
}
