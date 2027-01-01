import type { paths } from '@reimbear/api-types'
import { useState } from 'react'
import { useErrorText } from '../../../api/errors.ts'
import { Button, Dialog, Table, useToast } from '../../../components/index.ts'
import { Amount, DateField } from '../../../expenses/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { useDates } from './dates.ts'
import { type ExportFile, saveExport, usualClosingDate } from './exportFiles.ts'
import styles from './page.module.css'
import { TextButton } from './TextButton.tsx'

type Export = paths['/api/exports']['get']['responses'][200]['content']['application/json']['exports'][number]

type ExportListProps = { exports: Export[]; currency: string; offersFec: boolean }

/** The exports that were made. Their files can be taken again at any time: the numbers in them never change. */
export function ExportList({ exports, currency, offersFec }: ExportListProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const toast = useToast()
  const dates = useDates()
  const [isSaving, setSaving] = useState(false)
  /** The export whose FEC is asked for. */
  const [asked, setAsked] = useState<Export | null>(null)

  async function save(id: string, file: ExportFile) {
    setSaving(true)
    const code = await saveExport(id, file)
    setSaving(false)
    if (code !== null) toast.show({ kind: 'danger', message: errorText(code) })
    return code === null
  }

  if (exports.length === 0) return <p className={styles.muted}>{t('accounting.export.past.none')}</p>
  return (
    <>
      <Table
        className={styles.list}
        caption={t('accounting.export.past.title')}
        hideCaption
        rows={exports}
        rowKey={({ id }) => id}
        columns={[
          {
            id: 'name',
            header: t('accounting.export.past.name'),
            cell: ({ number }) => t('accounting.export.past.nameOf', { number }),
          },
          {
            id: 'made',
            header: t('accounting.export.past.made'),
            cell: ({ createdAt, createdBy }) =>
              t('accounting.export.past.madeBy', { date: dates.day(createdAt), name: createdBy.name }),
          },
          {
            id: 'entries',
            header: t('accounting.export.ready.entries'),
            cell: ({ firstEntry: first, lastEntry: last }) => t('accounting.export.past.numbers', { first, last }),
          },
          {
            id: 'amount',
            header: t('accounting.export.ready.amount'),
            align: 'end',
            cell: ({ total }) => <Amount amount={total} currency={currency} />,
          },
          {
            id: 'files',
            header: t('accounting.export.past.files'),
            cell: (one) => {
              const rest = { disabled: isSaving, of: t('accounting.export.past.of', { number: one.number }) }
              return (
                <span className={styles.actions}>
                  <TextButton {...rest} onClick={() => void save(one.id, { format: 'csv' })}>
                    {t('accounting.export.past.csv')}
                  </TextButton>
                  {offersFec && (
                    <TextButton {...rest} onClick={() => setAsked(one)}>
                      {t('accounting.export.past.fec')}
                    </TextButton>
                  )}
                  <TextButton {...rest} onClick={() => void save(one.id, { format: 'receipts' })}>
                    {t('accounting.export.past.receipts')}
                  </TextButton>
                </span>
              )
            },
          },
        ]}
      />
      {asked && (
        <FecDialog
          asked={asked}
          isSaving={isSaving}
          onClose={() => setAsked(null)}
          onSave={async (closingDate) => {
            if (await save(asked.id, { format: 'fec', closingDate })) setAsked(null)
          }}
        />
      )}
    </>
  )
}

type FecDialogProps = {
  asked: Export
  isSaving: boolean
  onClose: () => void
  onSave: (closingDate: string) => Promise<void>
}

function FecDialog({ asked: { number, createdAt }, isSaving, onClose, onSave }: FecDialogProps) {
  const { t } = useTranslation()
  const [closingDate, setClosingDate] = useState<string | null>(() => usualClosingDate(new Date(createdAt)))
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('accounting.export.fecFile.title', { number })}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('accounting.export.cancel')}
          </Button>
          <Button
            loading={isSaving}
            disabled={closingDate === null}
            onClick={() => closingDate !== null && void onSave(closingDate)}
          >
            {t('accounting.export.fecFile.download')}
          </Button>
        </>
      }
    >
      <DateField
        label={t('accounting.export.ready.closing')}
        hint={t('accounting.export.ready.closingHint')}
        value={closingDate}
        onChange={setClosingDate}
      />
    </Dialog>
  )
}
