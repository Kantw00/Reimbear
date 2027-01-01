import { formatAmount } from '@reimbear/core'
import { useState } from 'react'
import { useErrorText } from '../../../api/errors.ts'
import { classNames } from '../../../components/classNames.ts'
import { Alert, Button, Table, useToast } from '../../../components/index.ts'
import { Amount } from '../../../expenses/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { useDates } from '../Exports/dates.ts'
import { Section } from '../Exports/Parts.tsx'
import page from '../Exports/page.module.css'
import { CancelDialog } from './CancelDialog.tsx'
import { DownloadedBefore, type EarlierFile } from './DownloadedBefore.tsx'
import styles from './Payments.module.css'
import { type Payment, papersOf, SEND, savePayment } from './paymentFiles.ts'
import { ReimburseDialog } from './ReimburseDialog.tsx'

type PreparedPaymentProps = {
  payment: Payment
  /** Whether it was there already when it was asked for. */
  wasThere: boolean
  /** The files of cancelled payments that may pay the same. */
  earlierFiles: readonly EarlierFile[]
  onChange: () => Promise<void>
  onReimbursed: (payment: Payment) => void
}

/** A payment on its way: the file for the bank, then the word that the bank has paid, or the end of it. */
export function PreparedPayment({ payment, wasThere, earlierFiles, onChange, onReimbursed }: PreparedPaymentProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText()
  const toast = useToast()
  const dates = useDates()
  const [busy, setBusy] = useState(false)
  const [asked, setAsked] = useState<'reimburse' | 'cancel' | null>(null)
  const { id, number, currency, payments, hasFile, firstDownloadedAt } = payment
  const count = (wanted: 'file' | 'list') => payments.filter(({ way }) => way === wanted).length
  const papers = papersOf(payment.fileKind)
  const isDownloaded = firstDownloadedAt !== null
  const isPayable = isDownloaded || !hasFile
  const isStopped = payment.companyAccountStopped || payments.some(({ accountStopped }) => accountStopped)

  async function download() {
    setBusy(true)
    const code = await savePayment(id)
    if (code !== null) toast.show({ kind: 'danger', message: errorText(code) })
    await onChange()
    setBusy(false)
  }

  return (
    <Section title={t('accounting.payment.prepared.title', { number })}>
      <p className={page.muted}>
        {t('accounting.payment.prepared.about', {
          day: dates.day(payment.executeOn),
          name: payment.createdBy.name,
        })}
      </p>
      {wasThere && <Alert>{t('accounting.payment.prepared.again')}</Alert>}
      <Table
        className={classNames(page.list, styles.people)}
        caption={t('accounting.payment.prepared.title', { number })}
        hideCaption
        rows={payments}
        rowKey={({ person }) => person.userId}
        columns={[
          {
            id: 'name',
            header: t('accounting.payment.ready.name'),
            cell: ({ person }) => person.name,
            footer: t('accounting.payment.ready.total'),
          },
          {
            id: 'account',
            header: t('accounting.payment.ready.account'),
            cell: ({ byHand, ibanEnd, amount, way }) => {
              if (amount === 0) return t('accounting.payment.ready.nothing')
              if (byHand || ibanEnd === null) return t('accounting.payment.prepared.anotherWay')
              return (
                <span>
                  {t('accounting.payment.endsIn', { end: ibanEnd })}
                  {papers === 'both' && way === 'list' && (
                    <span className={page.note}> {t('accounting.payment.ready.fromList')}</span>
                  )}
                </span>
              )
            },
          },
          {
            id: 'for',
            header: t('accounting.payment.ready.for'),
            cell: ({ reports }) => <PaidFor reports={reports} currency={currency} />,
          },
          {
            id: 'amount',
            header: t('accounting.payment.ready.amount'),
            align: 'end',
            cell: ({ amount }) => <Amount amount={amount} currency={currency} />,
            footer: <Amount amount={payment.total} currency={currency} />,
          },
        ]}
      />
      <ul className={styles.files}>
        {hasFile && (
          <li>
            <strong>{`payments-${number}.${EXTENSIONS[papers]}`}</strong>
            <span>
              {papers === 'both'
                ? t('accounting.payment.ready.split', { file: count('file'), list: count('list') })
                : t('accounting.payment.prepared.inFile', { currency, count: count(papers) })}
            </span>
          </li>
        )}
        {payments
          .filter(({ byHand, amount }) => byHand && amount > 0)
          .map(({ person, amount }) => (
            <li key={person.userId}>
              <strong>
                {t('accounting.payment.prepared.notInFile', {
                  name: person.name,
                  amount: formatAmount(amount, currency, locale),
                })}
              </strong>
              <span>{t('accounting.payment.prepared.notInFileText')}</span>
            </li>
          ))}
      </ul>
      {earlierFiles.map((file) => (
        <DownloadedBefore key={file.number} file={file} />
      ))}
      {isStopped && <StoppedAccounts payment={payment} />}
      {/* It keeps its place once it was pressed: a second press must not reach what cannot be undone. */}
      {hasFile && (isDownloaded || !isStopped) && (
        <div className={page.next}>
          <Button variant={isDownloaded ? 'secondary' : 'primary'} loading={busy} onClick={() => void download()}>
            {isDownloaded
              ? t('accounting.payment.prepared.downloadAgain')
              : t(`accounting.payment.ready.${SEND[papers]}`)}
          </Button>
          <p className={page.muted}>
            {t(`accounting.payment.ready.${SEND[papers]}Hint`)}
            {payment.hasApostrophes && ` ${t('accounting.payment.ready.listNumbers')}`}
          </p>
        </div>
      )}
      <div className={page.next}>
        {isPayable && (
          <Button disabled={busy} onClick={() => setAsked('reimburse')}>
            {t('accounting.payment.prepared.reimburse')}
          </Button>
        )}
        <Button variant="quiet" onClick={() => setAsked('cancel')}>
          {t('accounting.payment.prepared.cancel')}
        </Button>
        {isPayable && <p className={page.muted}>{t('accounting.payment.prepared.reimburseHint')}</p>}
      </div>
      {asked === 'cancel' && <CancelDialog payment={payment} onClose={() => setAsked(null)} onChange={onChange} />}
      {asked === 'reimburse' && (
        <ReimburseDialog
          payment={payment}
          onClose={() => setAsked(null)}
          onChange={onChange}
          onReimbursed={onReimbursed}
        />
      )}
    </Section>
  )
}

/** What the file of a payment is called at its end. */
const EXTENSIONS = { file: 'xml', list: 'csv', both: 'zip' } as const

type PaidForProps = { reports: Payment['payments'][number]['reports']; currency: string }

/** The numbers of what a person is paid for, and under them each report that lowers the amount. */
function PaidFor({ reports, currency }: PaidForProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const paid = reports.filter(({ amount }) => amount >= 0)
  return (
    <span className={styles.paidFor}>
      {paid.length > 0 &&
        t('accounting.payment.prepared.numbers', { numbers: paid.map((one) => one.number).join(', ') })}
      {reports
        .filter(({ amount }) => amount < 0)
        .map(({ id, number, amount }) => (
          <span key={id} className={page.muted}>
            {' '}
            {t('accounting.payment.prepared.less', { number, amount: formatAmount(-amount, currency, locale) })}
          </span>
        ))}
    </span>
  )
}

const DOWNLOADED = { file: 'downloaded', list: 'downloadedList', both: 'downloadedBoth' } as const

/** Says which accounts of a prepared payment were held or replaced since, and what is left to do about its file. */
function StoppedAccounts({ payment }: { payment: Payment }) {
  const { t } = useTranslation()
  const dates = useDates()
  const { payments, companyAccountStopped, firstDownloadedAt, fileKind } = payment
  const names = payments.filter(({ accountStopped }) => accountStopped).map(({ person }) => person.name)
  return (
    <Alert kind="warning" title={t('accounting.payment.prepared.stopped.title')}>
      {names.length > 0 && <p>{t('accounting.payment.prepared.stopped.people', { names: names.join(', ') })}</p>}
      {companyAccountStopped && <p>{t('accounting.payment.prepared.stopped.company')}</p>}
      <p>
        {firstDownloadedAt === null
          ? t('accounting.payment.prepared.stopped.cancel')
          : t(`accounting.payment.prepared.stopped.${DOWNLOADED[papersOf(fileKind)]}`, {
              date: dates.day(firstDownloadedAt),
            })}
      </p>
    </Alert>
  )
}
