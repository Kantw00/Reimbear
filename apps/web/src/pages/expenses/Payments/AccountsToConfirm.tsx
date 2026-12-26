import type { paths } from '@reimbear/api-types'
import { useId, useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { Alert, Button, Dialog, useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { useDates } from '../Exports/dates.ts'
import { HeldAccount } from './HeldAccount.tsx'
import styles from './Payments.module.css'
import { ProofDialog } from './ProofDialog.tsx'
import { useDecidedFirst } from './useDecidedFirst.ts'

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
  const { person, changed, previousEnd, enteredAt } = account
  // The account of the company goes by its holder.
  const name = person?.name ?? account.name
  const date = dates.dayOf(enteredAt)
  const about = person === null ? 'companyText' : changed ? 'changedText' : 'firstText'
  return (
    <section className={styles.account} aria-labelledby={titleId}>
      <h2 id={titleId}>{t(`accounting.payment.confirm.${changed ? 'changed' : 'first'}`, { name })}</h2>
      <Alert kind="warning">{t(`accounting.payment.confirm.${about}`, { date })}</Alert>
      <dl>
        <div>
          <dt>{t('accounting.payment.confirm.before')}</dt>
          <dd>
            {previousEnd === null
              ? t('accounting.payment.confirm.none')
              : t('accounting.payment.endsIn', { end: previousEnd })}
          </dd>
        </div>
        <div>
          <dt>{t(`accounting.payment.confirm.${changed ? 'new' : 'only'}`)}</dt>
          <dd>{groupsOfFour(account.iban)}</dd>
        </div>
        <div>
          <dt>{t('accounting.payment.confirm.holder')}</dt>
          <dd>{account.name}</dd>
        </div>
      </dl>
      <div className={styles.choices}>
        <Button
          variant="secondary"
          aria-label={t('accounting.payment.confirm.yesOf', { name })}
          onClick={() => setAsked('confirm')}
        >
          {t('accounting.payment.confirm.yes')}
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
          title={t('accounting.payment.confirm.yesTitle')}
          description={t('accounting.payment.confirm.yesText', { name, iban: groupsOfFour(account.iban) })}
          action={t('accounting.payment.confirm.yes')}
          done={t('accounting.payment.confirm.confirmed')}
          send={(body) => api.POST('/api/bank-accounts/{id}/confirm', { params: { path: { id: account.id } }, body })}
          onClose={() => setAsked(null)}
          onDecided={onDecided}
        />
      )}
      {asked === 'refuse' && <RefuseDialog account={account} onClose={() => setAsked(null)} onDecided={onDecided} />}
    </section>
  )
}

type RefuseDialogProps = { account: Account; onClose: () => void; onDecided: OnDecided }

function RefuseDialog({ account, onClose, onDecided }: RefuseDialogProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const toast = useToast()
  const isDecidedFirst = useDecidedFirst()
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState<string | null>(null)
  // The account before can have been refused too: only a confirmed one is on hold.
  const { paidEnd: end } = account

  async function refuse() {
    setBusy(true)
    const { error } = await api.POST('/api/bank-accounts/{id}/refuse', { params: { path: { id: account.id } } })
    setBusy(false)
    if (error === undefined) {
      toast.show(
        end === null
          ? { kind: 'success', message: t('accounting.payment.confirm.refused') }
          : { kind: 'warning', message: t('accounting.payment.confirm.refusedChange', { end }) },
      )
    } else if (!isDecidedFirst(codeOf(error))) return setCode(codeOf(error))
    onClose()
    onDecided()
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('accounting.payment.confirm.noTitle')}
      description={
        end === null ? t('accounting.payment.confirm.noText') : t('accounting.payment.confirm.noTextChange', { end })
      }
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('accounting.payment.cancel')}
          </Button>
          <Button variant="danger" loading={busy} onClick={() => void refuse()}>
            {t('accounting.payment.confirm.refuse')}
          </Button>
        </>
      }
    >
      {code !== null && <Alert kind="danger">{errorText(code)}</Alert>}
    </Dialog>
  )
}
