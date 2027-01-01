import type { paths } from '@reimbear/api-types'
import type { RegionalLocale } from '@reimbear/core'
import { hasBankFile } from '@reimbear/payments'
import { useId, useState } from 'react'
import { takeAfterReturn } from '../../../api/after-sign-in.ts'
import { api } from '../../../api/client.ts'
import { useCompany } from '../../../api/company.tsx'
import { useErrorText } from '../../../api/errors.ts'
import { useSession } from '../../../api/session.tsx'
import { useApi } from '../../../api/useApi.ts'
import { Alert, Button, Skeleton } from '../../../components/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { DRAFT, type Draft } from './address.ts'
import styles from './BankAccount.module.css'
import { EnterAccount } from './EnterAccount.tsx'
import { emptyNational, firstNational } from './national.ts'
import { RefusedAccount } from './RefusedAccount.tsx'
import { SavedAccount } from './SavedAccount.tsx'

export type OwnAccounts = paths['/api/bank-account']['get']['responses'][200]['content']['application/json']

/** "Swiss francs", as a sentence names a currency. */
function nameOfCurrency(currency: string, locale: RegionalLocale): string {
  const parts = new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'name' }).formatToParts(2)
  return parts.find(({ type }) => type === 'currency')?.value ?? currency
}

/** Where the person is paid back: they enter the account, and someone else confirms it before it is used. */
export function BankAccount() {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText()
  const title = useId()
  const { user } = useSession()
  const { current } = useCompany()
  const { data, code, loading, reload } = useApi(async () => {
    const [accounts, settings] = await Promise.all([api.GET('/api/bank-account'), api.GET('/api/accounting-settings')])
    if (!accounts.data) return { error: accounts.error }
    if (!settings.data) return { error: settings.error }
    const { country, currency } = settings.data
    return { data: { accounts: accounts.data, country, currency } }
  }, [current?.id])
  const [draft, setDraft] = useState<Draft | null>(() =>
    user && current ? takeAfterReturn(DRAFT, { userId: user.id, companyId: current.id }) : null,
  )
  const [isChanging, setChanging] = useState(draft !== null)
  if (!user || !current) return null

  function content({ accounts, country, currency }: NonNullable<typeof data>) {
    const hasAccount = accounts.confirmed !== null || accounts.pending !== null
    if (hasAccount && !isChanging) {
      return <SavedAccount accounts={accounts} company={current?.name ?? ''} onChange={() => setChanging(true)} />
    }
    if (accounts.refused && !hasAccount && !isChanging) {
      return (
        <RefusedAccount
          account={accounts.refused}
          held={accounts.held}
          company={current?.name ?? ''}
          onEnter={() => setChanging(true)}
        />
      )
    }
    const empty = { street: '', buildingNumber: '', postCode: '', town: '', country }
    const { bankCountry, ...kept } = draft ?? { name: user?.name ?? '', address: empty }
    const national =
      draft === null ? firstNational(country) : bankCountry === undefined ? null : emptyNational(bankCountry)
    return (
      <EnterAccount
        start={{ iban: '', national, ...kept }}
        isBack={draft !== null}
        owner={{ userId: user?.id ?? '', companyId: current?.id ?? '' }}
        company={current?.name ?? ''}
        country={country}
        // Without a file for the bank, no IBAN is out of its reach.
        fileCurrency={hasBankFile({ country, currency }) ? currency : null}
        onSaved={async () => {
          await reload()
          setDraft(null)
          setChanging(false)
        }}
        onCancel={hasAccount ? () => setChanging(false) : undefined}
      />
    )
  }

  return (
    <section className={styles.section} aria-labelledby={title}>
      <div className={styles.words}>
        <h2 id={title}>{t('notices.bank.title')}</h2>
        {data && (
          <p className={styles.muted}>{t('notices.bank.intro', { currency: nameOfCurrency(data.currency, locale) })}</p>
        )}
      </div>
      {code !== null && (
        <Alert kind="danger">
          <p>{errorText(code)}</p>
          <Button variant="secondary" loading={loading} onClick={() => void reload()}>
            {t('notices.retry')}
          </Button>
        </Alert>
      )}
      {data ? content(data) : code === null && <Skeleton lines={4} />}
    </section>
  )
}
