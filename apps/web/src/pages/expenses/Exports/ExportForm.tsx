import type { paths } from '@reimbear/api-types'
import { useState } from 'react'
import { api } from '../../../api/client.ts'
import { useErrorText } from '../../../api/errors.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { Alert, Button, Checkbox, EmptyState, Select, Table, useToast } from '../../../components/index.ts'
import { Amount, DateField } from '../../../expenses/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { useDates } from './dates.ts'
import { type ExportFile, saveExport, usualClosingDate } from './exportFiles.ts'
import { MessageLink } from './Parts.tsx'
import styles from './page.module.css'
import type { useCreation } from './useCreation.ts'

type Ready = paths['/api/exports/ready']['get']['responses'][200]['content']['application/json']

/** The refusals that end in the accounting settings. */
const IN_SETTINGS = ['ACCOUNTING_SETTINGS_MISSING', 'FEC_ACCOUNT_INVALID', 'SIREN_MISSING']

type ExportFormProps = {
  ready: Ready
  offersFec: boolean
  creation: ReturnType<typeof useCreation<{ reportIds: string[] }>>
  /** Asks the lists again, whatever the answer was: it can have been lost on the way. */
  onAnswer: () => Promise<void>
}

/** What is reviewed and not exported yet, to choose from. */
export function ExportForm({ ready, offersFec, creation, onAnswer }: ExportFormProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const toast = useToast()
  const dates = useDates()
  const [month, setMonth] = useState('')
  /** The ids that are ticked, or null for all of them. */
  const [chosen, setChosen] = useState<readonly string[] | null>(creation.kept?.reportIds ?? null)
  const [isFec, setFec] = useState(false)
  const [closingDate, setClosingDate] = useState<string | null>(() => usualClosingDate(new Date()))
  const [withReceipts, setWithReceipts] = useState(true)
  const [busy, setBusy] = useState(false)

  const { currency, months } = ready
  // The month can have been exported since it was chosen.
  const shownMonth = months.some((one) => one.month === month) ? month : ''
  const rows = months.filter((one) => shownMonth === '' || one.month === shownMonth).flatMap(({ reports }) => reports)
  const isChosen = (id: string) => chosen === null || chosen.includes(id)
  const inExport = rows.filter(({ id }) => isChosen(id))
  const entries = inExport.reduce((sum, { expenses }) => sum + expenses, 0)
  const total = inExport.reduce((sum, report) => sum + report.total, 0)

  if (months.length === 0) {
    return (
      <EmptyState title={t('accounting.export.ready.none')} titleLevel={3}>
        {t('accounting.export.ready.noneText')}
      </EmptyState>
    )
  }

  function choose(id: string, ticked: boolean) {
    const now = inExport.map((report) => report.id)
    setChosen(ticked ? [...now, id] : now.filter((one) => one !== id))
  }

  async function send() {
    // In one order, so that the same choice is the same request.
    const reportIds = inExport.map(({ id }) => id).sort()
    setBusy(true)
    // What comes in meanwhile was not chosen.
    setChosen(reportIds)
    const files: ExportFile[] = [
      isFec && closingDate !== null ? { format: 'fec', closingDate } : { format: 'csv' },
      ...(withReceipts ? [{ format: 'receipts' as const }] : []),
    ]
    let id = ''
    const refusal = await creation.send({ reportIds }, (requestId) => {
      id = requestId
      return api.POST('/api/exports', { body: { id: requestId, reportIds } })
    })
    await onAnswer()
    if (refusal === null) {
      setChosen(null)
      for (const file of files) {
        const code = await saveExport(id, file)
        // The export is made, and its files wait in the list.
        if (code !== null) toast.show({ kind: 'danger', message: errorText(code) })
      }
    }
    setBusy(false)
  }

  return (
    <>
      <div className={styles.fields}>
        <Select
          label={t('accounting.export.ready.period')}
          value={shownMonth}
          onChange={(event) => {
            setMonth(event.target.value)
            setChosen(null)
          }}
        >
          <option value="">{t('accounting.export.ready.all')}</option>
          {months.map((one) => (
            <option key={one.month} value={one.month}>
              {dates.month(one.month)}
            </option>
          ))}
        </Select>
        <Select
          label={t('accounting.export.ready.format')}
          value={isFec ? 'fec' : 'csv'}
          onChange={(event) => setFec(event.target.value === 'fec')}
        >
          <option value="csv">{t('accounting.export.ready.csv')}</option>
          {offersFec && <option value="fec">{t('accounting.export.ready.fec')}</option>}
        </Select>
        {isFec && (
          <DateField
            label={t('accounting.export.ready.closing')}
            hint={t('accounting.export.ready.closingHint')}
            value={closingDate}
            onChange={setClosingDate}
          />
        )}
      </div>
      <Checkbox
        label={t('accounting.export.ready.receipts')}
        checked={withReceipts}
        onChange={(event) => setWithReceipts(event.target.checked)}
      />
      <Checkbox
        label={t('accounting.export.ready.chooseAll')}
        checked={inExport.length === rows.length}
        onChange={(event) => setChosen(event.target.checked ? null : [])}
      />
      <Table
        className={styles.list}
        caption={t('accounting.export.ready.caption')}
        rows={rows}
        rowKey={({ id }) => id}
        columns={[
          {
            id: 'name',
            header: t('accounting.export.ready.name'),
            cell: ({ id, title, isReversal }) => (
              <Checkbox
                label={isReversal ? t('accounting.export.ready.reversal', { title }) : title}
                checked={isChosen(id)}
                onChange={(event) => choose(id, event.target.checked)}
              />
            ),
            footer: t('accounting.export.ready.total'),
          },
          { id: 'person', header: t('accounting.export.ready.person'), cell: ({ owner }) => owner.name },
          {
            id: 'reviewed',
            header: t('accounting.export.ready.reviewed'),
            cell: ({ reviewedAt }) => dates.day(reviewedAt),
          },
          {
            id: 'entries',
            header: t('accounting.export.ready.entries'),
            align: 'end',
            cell: ({ expenses }) => expenses,
            footer: entries,
          },
          {
            id: 'amount',
            header: t('accounting.export.ready.amount'),
            align: 'end',
            cell: (report) => <Amount amount={report.total} currency={currency} />,
            footer: <Amount amount={total} currency={currency} />,
          },
        ]}
      />
      {creation.code !== null && (
        <Alert kind="danger">
          <p>
            {errorText(creation.code)} {creation.code === 'UNKNOWN' && t('accounting.export.ready.lost')}
          </p>
          {IN_SETTINGS.includes(creation.code) && (
            <MessageLink to={EXPENSE_PATHS.accounting}>{t('accounting.export.settings')}</MessageLink>
          )}
        </Alert>
      )}
      <div className={styles.next}>
        <Button
          loading={busy}
          disabled={inExport.length === 0 || (isFec && closingDate === null)}
          onClick={() => void send()}
        >
          {t('accounting.export.ready.send', { count: entries })}
        </Button>
      </div>
    </>
  )
}
