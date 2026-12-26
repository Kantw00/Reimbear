import { useState } from 'react'
import { api } from '../../../api/client.ts'
import { useSession } from '../../../api/session.tsx'
import { useApi } from '../../../api/useApi.ts'
import { Alert, Stamp } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { AccountingPage, Current, OlderButton, Result, Section } from '../Exports/Parts.tsx'
import { useCreation } from '../Exports/useCreation.ts'
import { usePages } from '../Exports/usePages.ts'
import { AccountsToConfirm } from './AccountsToConfirm.tsx'
import { CompanyAccount } from './CompanyAccount.tsx'
import { earlierFilesIn } from './DownloadedBefore.tsx'
import { NewPayment, type NewPaymentContent } from './NewPayment.tsx'
import { PastPayments } from './PastPayments.tsx'
import styles from './Payments.module.css'
import { PreparedPayment } from './PreparedPayment.tsx'
import { type Payment, toldBy } from './paymentFiles.ts'

/** The currencies whose banks take the format pain.001. The others get a list for a spreadsheet. */
const PAIN_CURRENCIES = ['CHF', 'EUR']

/** Whether an answer did not come, or not the last time that it was asked for. */
const isUnknown = ({ data, code }: { data: unknown; code: string | null }) => data === null || code !== null

/** The last step: who gets how much, the file for the bank, and the word that it is paid. */
export function Payments() {
  const { t } = useTranslation()
  const { user } = useSession()
  const ready = useApi(() => api.GET('/api/payments/ready'), [])
  const company = useApi(() => api.GET('/api/companies/current'), [])
  const list = usePages((before) =>
    api.GET('/api/payments', { params: { query: before === undefined ? {} : { before } } }),
  )
  const payments = list.pages.flatMap(({ batches }) => batches)
  const creation = useCreation<NewPaymentContent>('payment', payments)
  /** The payment that was just marked as reimbursed. */
  const [reimbursed, setReimbursed] = useState<Payment | null>(null)

  const reload = async () => {
    await Promise.all([ready.reload(), list.reload()])
  }
  const prepared = payments.filter(({ state }) => state === 'prepared')
  const past = payments.filter(({ state }) => state !== 'prepared')
  const isNobodyOwed = ready.data?.people.length === 0
  // Once a bank has carried out one, it reads our files.
  const isFirstFile =
    list.data !== null &&
    list.code === null &&
    !payments.some(({ state, fileKind }) => state === 'reimbursed' && fileKind === 'pain.001')
  const isOnItsWay = prepared.some(({ hasFile, fileKind }) => hasFile && fileKind === 'pain.001')
  const isToCome = PAIN_CURRENCIES.includes(ready.data?.currency ?? '') && (ready.data?.people.length ?? 0) > 0

  return (
    <AccountingPage title={t('shell.pages.payments')} intro={t('accounting.payment.intro')}>
      {reimbursed && (
        <Result key={reimbursed.id}>
          <div className={styles.reimbursed}>
            <Stamp size={56} />
            <p>
              {t('accounting.payment.reimbursed.text', {
                number: reimbursed.number,
                count: toldBy(reimbursed, user?.id).length,
              })}
            </p>
          </div>
        </Result>
      )}
      {/* A decision also changes what a prepared payment can still do. */}
      <AccountsToConfirm onDecided={() => void reload()} />
      {isFirstFile && (isOnItsWay || isToCome) && (
        <Alert title={t('accounting.payment.firstFile.title')}>{t('accounting.payment.firstFile.text')}</Alert>
      )}
      {prepared.map((payment) => {
        const isNew = creation.made?.id === payment.id
        return (
          <Result key={payment.id} isNew={isNew}>
            <PreparedPayment
              payment={payment}
              wasThere={isNew && creation.made?.again === true}
              earlierFiles={earlierFilesIn(payment, payments)}
              onChange={reload}
              onReimbursed={setReimbursed}
            />
          </Result>
        )
      })}
      <Section title={t('accounting.payment.ready.title')}>
        <Current asked={ready.data === null ? ready : isUnknown(company) ? company : ready} isEmpty={isNobodyOwed}>
          {ready.data && company.data && (
            <>
              <CompanyAccount
                account={ready.data.companyAccount}
                company={company.data}
                onEntered={() => void ready.reload()}
              />
              <NewPayment
                ready={ready.data}
                country={company.data.country}
                creation={creation}
                onAnswer={reload}
                onSend={() => setReimbursed(null)}
              />
            </>
          )}
        </Current>
      </Section>
      {(isUnknown(list) || past.length > 0) && (
        <Section title={t('accounting.payment.past.title')}>
          <Current asked={list} isEmpty={past.length === 0}>
            <PastPayments payments={past} />
          </Current>
        </Section>
      )}
      {list.hasOlder && <OlderButton ask={list.askOlder}>{t('accounting.payment.past.older')}</OlderButton>}
    </AccountingPage>
  )
}
