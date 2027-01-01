import type { paths } from '@reimbear/api-types'
import { type AnyCountry, COUNTRY_CODES } from '@reimbear/core'
import { type FormEvent, useId, useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { Alert, Button, Dialog, Select, TextField, useToast } from '../../../components/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import page from '../Exports/page.module.css'
import { TextButton } from '../Exports/TextButton.tsx'
import { Proof, useProof } from './Proof.tsx'

type Account = paths['/api/payments/ready']['get']['responses'][200]['content']['application/json']['companyAccount']

type CompanyAccountProps = {
  account: Account
  /** Whose account it is, and where: what the form starts with. */
  company: { name: string; country: AnyCountry }
  onEntered: () => void
}

/** The account that everything is paid from: which one it is, or what it waits for. */
export function CompanyAccount({ account, company, onEntered }: CompanyAccountProps) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const end = account.ibanEnd ?? ''
  return (
    <div>
      {account.state === 'confirmed' ? (
        <p>
          {t('accounting.payment.company.from', { end })}{' '}
          <TextButton onClick={() => setOpen(true)}>{t('accounting.payment.company.change')}</TextButton>
        </p>
      ) : (
        <div className={page.section}>
          {account.state === 'pending' || account.state === 'held' ? (
            <Alert kind="warning" title={t(`accounting.payment.company.${account.state}`)}>
              {t(`accounting.payment.company.${account.state}Text`, { end })}
            </Alert>
          ) : (
            <Alert kind="warning" title={t('accounting.payment.company.missing')}>
              {t('accounting.payment.company.missingText')}
            </Alert>
          )}
          <div>
            <Button variant={account.state === 'none' ? 'primary' : 'secondary'} onClick={() => setOpen(true)}>
              {t(`accounting.payment.company.${account.state === 'none' ? 'enter' : 'change'}`)}
            </Button>
          </div>
        </div>
      )}
      {isOpen && <AccountDialog company={company} onClose={() => setOpen(false)} onEntered={onEntered} />}
    </div>
  )
}

const OF_IBAN = ['IBAN_INVALID', 'QR_IBAN']

type AccountDialogProps = Pick<CompanyAccountProps, 'company' | 'onEntered'> & { onClose: () => void }

function AccountDialog({ company, onClose, onEntered }: AccountDialogProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText()
  const toast = useToast()
  const proof = useProof()
  const formId = useId()
  const [typed, setTyped] = useState({
    ...{ iban: '', name: company.name, street: '', buildingNumber: '', postCode: '', town: '' },
    country: company.country as string,
  })
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState<string | null>(null)
  const nameOf = new Intl.DisplayNames(locale, { type: 'region' })
  const countries = COUNTRY_CODES.map((id) => ({ id, name: nameOf.of(id) ?? id })).sort((a, b) =>
    a.name.localeCompare(b.name, locale),
  )

  const field = (name: keyof typeof typed) => ({
    name,
    value: typed[name],
    onChange: (event: { target: { value: string } }) => setTyped((now) => ({ ...now, [name]: event.target.value })),
  })

  async function save(event: FormEvent) {
    event.preventDefault()
    const given = proof.take()
    if (given === null || busy) return
    const { iban, name, street, buildingNumber, ...place } = typed
    const address = { ...place, ...(street && { street }), ...(buildingNumber && { buildingNumber }) }
    setBusy(true)
    const { error } = await api.PUT('/api/company-account', { body: { iban, name, address, ...given } })
    setBusy(false)
    if (error !== undefined) return setCode(codeOf(error))
    toast.show({ kind: 'success', message: t('accounting.payment.company.saved') })
    onClose()
    onEntered()
  }

  const isOfIban = code !== null && OF_IBAN.includes(code)
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('accounting.payment.company.title')}
      description={t('accounting.payment.company.description')}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('accounting.payment.cancel')}
          </Button>
          <Button type="submit" form={formId} loading={busy}>
            {t('accounting.payment.company.save')}
          </Button>
        </>
      }
    >
      <form id={formId} className={page.section} onSubmit={(event) => void save(event)}>
        <TextField
          label={t('accounting.payment.company.iban')}
          {...field('iban')}
          required
          maxLength={60}
          autoComplete="off"
          spellCheck={false}
          error={isOfIban ? errorText(code) : undefined}
        />
        <TextField label={t('accounting.payment.confirm.holder')} {...field('name')} required maxLength={200} />
        <div className={page.fields}>
          <TextField label={t('accounting.payment.company.street')} {...field('street')} optional maxLength={70} />
          <TextField
            label={t('accounting.payment.company.number')}
            {...field('buildingNumber')}
            optional
            maxLength={16}
          />
          <TextField label={t('accounting.payment.company.postCode')} {...field('postCode')} required maxLength={16} />
          <TextField label={t('accounting.payment.company.town')} {...field('town')} required maxLength={35} />
        </div>
        <Select label={t('accounting.payment.company.country')} {...field('country')}>
          {countries.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </Select>
        <Proof proof={proof} code={isOfIban ? null : code} />
      </form>
    </Dialog>
  )
}
