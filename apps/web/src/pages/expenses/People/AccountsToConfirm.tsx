import type { paths } from '@reimbear/api-types'
import { type Country, can, TIME_ZONES } from '@reimbear/core'
import { useEffect, useEffectEvent, useId, useState } from 'react'
import { keepForReturn, type Owner, takeAfterReturn } from '../../../api/after-sign-in.ts'
import { api } from '../../../api/client.ts'
import { useCompany } from '../../../api/company.tsx'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { useSession } from '../../../api/session.tsx'
import { useCompanyCountry } from '../../../api/useCompanyCountry.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { useAddressed } from '../../../app/useAddressed.ts'
import { Alert, Button, useToast } from '../../../components/index.ts'
import { dateLocale } from '../../../i18n/dates.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { groupIban } from '../../admin/account/iban-check.ts'
import { PaymentSlip } from '../../admin/account/PaymentSlip.tsx'
import { ProofDialog } from '../../admin/account/ProofDialog.tsx'
import { useProof } from '../../admin/account/useProof.ts'
import { HeldAccount } from '../Payments/HeldAccount.tsx'
import { useDecidedFirst } from '../Payments/useDecidedFirst.ts'
import styles from './AccountsToConfirm.module.css'
import type { Company } from './company.ts'

type ToDecide = paths['/api/bank-accounts/pending']['get']['responses'][200]['content']['application/json']
type Account = ToDecide['accounts'][number]

/**
 * The bank accounts that no accountant can confirm, so that administrators do: that of the only accountant, or all of
 * them when there is none. Someone who prepares the payments confirms accounts there instead.
 */
export function AccountsToConfirm({ company }: { company: Company }) {
  const { user } = useSession()
  const { current } = useCompany()
  const accountants = company.people.filter(({ roles }) => can(roles, 'payment.prepare'))
  if (!user || !current || can(current.roles, 'payment.prepare') || accountants.length > 1) return null
  return <Waiting companyName={current.name} owner={{ userId: user.id, companyId: current.id }} />
}

/** That the accounts were on the page when the person left it to sign in again. */
const SHOWN = 'accounts-to-confirm'

function Waiting({ companyName, owner }: { companyName: string; owner: Owner }) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const title = useId()
  const part = useAddressed<HTMLElement>('accounts')
  // Each look at whole account numbers is written in the log, so it takes a decision to look.
  const [toDecide, setToDecide] = useState<ToDecide | null>(null)
  const [loading, setLoading] = useState(false)
  const [code, setCode] = useState<string | null>(null)
  const country = useCompanyCountry()
  const keep = () => keepForReturn(SHOWN, owner, true)

  // They had decided to look before they had to sign in again, and come back to the same accounts.
  const comeBack = useEffectEvent(() => {
    if (takeAfterReturn(SHOWN, owner) === null) return
    part.current?.focus()
    void show()
  })
  useEffect(() => comeBack(), [])

  async function show() {
    setLoading(true)
    const { data, error } = await api.GET('/api/bank-accounts/pending')
    setLoading(false)
    setCode(error ? codeOf(error) : null)
    if (data) setToDecide(data)
  }

  return (
    <section ref={part} id="accounts" tabIndex={-1} className={styles.section} aria-labelledby={title}>
      <div className={styles.words}>
        <h2 id={title}>{t('notices.bank.confirm.title')}</h2>
        <p>{t('notices.bank.confirm.text')}</p>
      </div>
      {code !== null && <Alert kind="danger">{errorText(code)}</Alert>}
      {toDecide === null && (
        <Button className={styles.show} variant="secondary" loading={loading} onClick={() => void show()}>
          {t('notices.bank.confirm.show')}
        </Button>
      )}
      {toDecide && toDecide.accounts.length + toDecide.held.length === 0 && (
        <p role="status">{t('notices.bank.confirm.none')}</p>
      )}
      {toDecide?.accounts.map((account) => (
        <OneAccount
          key={account.id}
          account={account}
          companyName={companyName}
          country={country}
          onDecided={() => void show()}
          onLeave={keep}
        />
      ))}
      {toDecide?.held.map((account) => (
        <HeldAccount key={account.id} account={account} onDecided={() => void show()} onLeave={keep} />
      ))}
    </section>
  )
}

type OneAccountProps = {
  account: Account
  companyName: string
  /** That of the company, whose time counts. */
  country: Country | null
  onDecided: () => void
  /** Called before the person leaves to sign in again. */
  onLeave: () => void
}

function OneAccount({ account, companyName, country, onDecided, onLeave }: OneAccountProps) {
  const { t, i18n } = useTranslation()
  const errorText = useErrorText()
  const toast = useToast()
  const isDecidedFirst = useDecidedFirst()
  const title = useId()
  const [refusing, setRefusing] = useState(false)
  const [code, setCode] = useState<string | null>(null)
  const { person, iban, enteredAt, changed, previousEnd } = account
  const params = { path: { id: account.id } }
  const date = new Intl.DateTimeFormat(dateLocale(i18n.language), {
    ...{ dateStyle: 'long', timeStyle: 'short' },
    ...(country && { timeZone: TIME_ZONES[country] }),
  }).format(new Date(enteredAt))

  const proof = useProof(async (password) => {
    const body = password === undefined ? {} : { password }
    const { error, response } = await api.POST('/api/bank-accounts/{id}/confirm', { params, body })
    if (response.ok) toast.show({ kind: 'success', message: t('notices.bank.confirm.accepted') })
    else if (!isDecidedFirst(codeOf(error))) return codeOf(error)
    onDecided()
    return null
  })

  async function refuse() {
    setRefusing(true)
    const { error, response } = await api.POST('/api/bank-accounts/{id}/refuse', { params })
    setRefusing(false)
    if (response.ok) toast.show({ kind: 'warning', message: t('notices.bank.confirm.refused') })
    else if (!isDecidedFirst(codeOf(error))) return setCode(codeOf(error))
    onDecided()
  }

  const refusal = code ?? proof.code
  return (
    <section className={styles.account} aria-labelledby={title}>
      <div className={styles.facts}>
        <h3 id={title}>
          {person
            ? t('notices.bank.confirm.of', { name: person.name })
            : t('notices.bank.confirm.ofCompany', { company: companyName })}
        </h3>
        <p className={styles.quiet}>
          {t(changed ? 'notices.bank.confirm.changedOn' : 'notices.bank.confirm.enteredOn', { date })}
        </p>
        <p>
          {person ? t('notices.bank.confirm.advice', { name: person.name }) : t('notices.bank.confirm.adviceCompany')}
        </p>
        {previousEnd !== null && (
          <dl className={styles.before}>
            <div>
              <dt>{t('notices.bank.confirm.before')}</dt>
              <dd>{t('notices.bank.confirm.beforeEnd', { end: previousEnd })}</dd>
            </div>
            <div>
              <dt>{t('notices.bank.confirm.now')}</dt>
              <dd>{groupIban(iban)}</dd>
            </div>
          </dl>
        )}
        {refusal !== null && <Alert kind="danger">{errorText(refusal)}</Alert>}
        <div className={styles.actions}>
          <Button loading={proof.sending} onClick={() => void proof.start()}>
            {t('notices.bank.confirm.accept')}
          </Button>
          <Button variant="danger" loading={refusing} onClick={() => void refuse()}>
            {t('notices.bank.confirm.refuse')}
          </Button>
        </div>
      </div>
      <PaymentSlip name={account.name} iban={groupIban(iban)} address={account.address} />
      <ProofDialog
        {...proof.dialog}
        description={t('notices.bank.confirm.proofText', { end: iban.slice(-4) })}
        action={t('notices.bank.confirm.accept')}
        returnTo={EXPENSE_PATHS.people}
        onLeave={onLeave}
      />
    </section>
  )
}
