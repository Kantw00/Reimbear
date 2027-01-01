import type { paths } from '@reimbear/api-types'
import { useId, useState } from 'react'
import { api } from '../../../api/client.ts'
import { useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { Alert, Button } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { useAccountLines } from '../../admin/account/national.ts'
import { useCountryNames } from '../../admin/account/useCountryNames.ts'
import { useDates } from '../Exports/dates.ts'
import { wordsFor } from './confirming.ts'
import { HeldAccount } from './HeldAccount.tsx'
import styles from './Payments.module.css'
import { ProofDialog } from './ProofDialog.tsx'
import { RefuseDialog } from './RefuseDialog.tsx'

type Account =
  paths['/api/bank-accounts/pending']['get']['responses'][200]['content']['application/json']['accounts'][number]

type OnDecided = () => void

/** In groups of four, as it is printed on a card. */
const groupsOfFour = (iban: string) => iban.replace(/(.{4})(?=.)/g, '$1 ')

/**
 * The accounts that wait for the person to confirm them, each whole beside the end of the one before, and those that
 * are on hold until the person says that they are still right. It shows nothing when there is none, so it can stand on
 * any page.
 */
export function AccountsToConfirm({ onDecided }: { onDecided?: OnDecided }) {
  const errorText = useErrorText()
  const { data, code, reload } = useApi(() => api.GET('/api/bank-accounts/pending'), [])
  if (data === null) return code && <Alert kind="danger">{errorText(code)}</Alert>
  const decided = () => {
    void reload()
    onDecided?.()
  }
  return (
    <>
      {data.accounts.map((account) => (
        <AccountToConfirm key={account.id} account={account} onDecided={decided} />
      ))}
      {data.held.map((account) => (
        <HeldAccount key={account.id} account={account} onDecided={decided} />
      ))}
    </>
  )
}

function AccountToConfirm({ account, onDecided }: { account: Account; onDecided: OnDecided }) {
  const { t } = useTranslation()
  const dates = useDates()
  const titleId = useId()
  const [asked, setAsked] = useState<'confirm' | 'refuse' | null>(null)
  const linesOf = useAccountLines()
  const { nameOf } = useCountryNames()
  const { person, changed, previousEnd, enteredAt, national } = account
  const words = wordsFor(national)
  // The account of the company goes by its holder.
  const name = person?.name ?? account.name
  const date = dates.day(enteredAt)
  const about = person === null ? 'companyText' : changed ? 'changedText' : 'firstText'
  return (
    <section className={styles.account} aria-labelledby={titleId}>
      <h2 id={titleId}>{t(`${words}.${changed ? 'changed' : 'first'}`, { name })}</h2>
      <Alert kind="warning">{t(`accounting.payment.confirm.${about}`, { date })}</Alert>
      <dl>
        {person && (
          <div>
            <dt>{t('auth.email')}</dt>
            <dd>{person.email}</dd>
          </div>
        )}
        <div>
          <dt>{t('accounting.payment.confirm.before')}</dt>
          <dd>
            {previousEnd === null
              ? t('accounting.payment.confirm.none')
              : t('accounting.payment.endsIn', { end: previousEnd })}
          </dd>
        </div>
        {(national === null
          ? [{ label: t(`accounting.payment.confirm.${changed ? 'new' : 'only'}`), value: groupsOfFour(account.iban) }]
          : linesOf(national, nameOf(national.country))
        ).map(({ label, value }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
        <div>
          <dt>{t('accounting.payment.confirm.holder')}</dt>
          <dd>{account.name}</dd>
        </div>
      </dl>
      <div className={styles.choices}>
        <Button variant="secondary" aria-label={t(`${words}.yesOf`, { name })} onClick={() => setAsked('confirm')}>
          {t(`${words}.yes`)}
        </Button>
        <Button
          variant="danger"
          aria-label={t('accounting.payment.confirm.noOf', { name })}
          onClick={() => setAsked('refuse')}
        >
          {t('accounting.payment.confirm.no')}
        </Button>
      </div>
      {asked === 'confirm' && (
        <ProofDialog
          title={t(`${words}.yesTitle`)}
          description={
            national === null
              ? t('accounting.payment.confirm.yesText', { name, iban: groupsOfFour(account.iban) })
              : t('accounting.payment.confirm.national.yesText', { name, number: national.accountNumber })
          }
          action={t(`${words}.yes`)}
          done={t(`${words}.confirmed`)}
          send={(body) => api.POST('/api/bank-accounts/{id}/confirm', { params: { path: { id: account.id } }, body })}
          onClose={() => setAsked(null)}
          onDecided={onDecided}
        />
      )}
      {asked === 'refuse' && <RefuseDialog account={account} onClose={() => setAsked(null)} onDecided={onDecided} />}
    </section>
  )
}
