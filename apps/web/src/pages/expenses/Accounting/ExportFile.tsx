import type { CsvFormat } from '@reimbear/exports'
import { useState } from 'react'
import { useSession } from '../../../api/session.tsx'
import { Button, Checkbox, Dialog, Select, Tabs, TextField } from '../../../components/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { hasFec } from '../configure/accounts.ts'
import { Section } from '../configure/ConfigurePage.tsx'
import listStyles from '../configure/configure.module.css'
import { countryName } from '../configure/format.ts'
import { TextButton } from '../configure/TextButton.tsx'
import styles from './Accounting.module.css'
import {
  formatOfCountry,
  HABITS,
  type Habit,
  habitOf,
  hasColumn,
  OPTIONAL_COLUMNS,
  toggleColumn,
  withAmounts,
  withHabit,
} from './csvFormat.ts'
import type { Draft } from './draft.ts'
import { csvText, fecText } from './example.ts'
import { Preview, type PreviewProps } from './Preview.tsx'

type ExportFileProps = {
  draft: Draft
  country: string
  currency: string
  /** The rate of the examples, in hundredths of a percent. */
  vatRate: number | null
  today: string
  isSirenWrong: boolean
  readOnly: boolean
  onFormat: (format: CsvFormat) => void
  onSiren: (siren: string) => void
}

/** The file for the accounting software, with the lines that these settings write. */
export function ExportFile({
  draft,
  country,
  currency,
  vatRate,
  today,
  isSirenWrong,
  readOnly,
  onFormat,
  onSiren,
}: ExportFileProps) {
  const { t } = useTranslation()
  const { user } = useSession()
  const person = { id: user?.id ?? '', name: user?.name ?? '' }
  const preview = { draft, around: { currency, vatRate, today, person } }
  const csv = (
    <Csv format={draft.format ?? formatOfCountry(country)} preview={preview} readOnly={readOnly} onChange={onFormat} />
  )
  return (
    <Section id="file" title={t('configure.accounting.file.title')} text={t('configure.accounting.file.text')}>
      {!hasFec(country, currency) ? (
        csv
      ) : (
        <Tabs
          label={t('configure.accounting.file.kinds')}
          tabs={[
            {
              id: 'fec',
              label: 'FEC',
              content: (
                <div className={listStyles.form}>
                  <TextField
                    className={styles.siren}
                    label={t('configure.accounting.file.siren')}
                    hint={t('configure.accounting.file.sirenHint')}
                    error={isSirenWrong ? t('configure.accounting.file.sirenWrong') : undefined}
                    inputMode="numeric"
                    disabled={readOnly}
                    value={draft.texts.siren}
                    onChange={(event) => onSiren(event.target.value)}
                  />
                  <Preview {...preview} lines={(entry) => fecText(entry)}>
                    <p>{t('configure.accounting.file.fecFixed')}</p>
                  </Preview>
                </div>
              ),
            },
            { id: 'csv', label: 'CSV', content: csv },
          ]}
        />
      )}
    </Section>
  )
}

type CsvProps = {
  format: CsvFormat
  preview: Pick<PreviewProps, 'draft' | 'around'>
  readOnly: boolean
  onChange: (format: CsvFormat) => void
}

/** The day of the choices of dates: its three parts cannot be taken for one another. */
const DATES: Record<CsvFormat['dates'], string> = {
  'DD.MM.YYYY': '31.12.2026',
  'DD/MM/YYYY': '31/12/2026',
  'YYYY-MM-DD': '2026-12-31',
  YYYYMMDD: '20261231',
}

function Csv({ format, preview, readOnly, onChange }: CsvProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const [isOpen, setOpen] = useState(false)
  const habit = habitOf(format)
  const text = (key: 'semicolon' | 'comma' | 'tab' | 'debitCredit' | 'signed' | 'excel') =>
    t(`configure.accounting.file.${key}`)

  function choice<Key extends 'delimiter' | 'decimal' | 'dates' | 'amounts' | 'encoding'>(
    key: Key,
    options: Record<CsvFormat[Key], string>,
    change: (value: CsvFormat[Key]) => CsvFormat = (value) => ({ ...format, [key]: value }),
  ) {
    const values = Object.keys(options) as CsvFormat[Key][]
    return (
      <Select
        label={t(`configure.accounting.file.${key as 'delimiter'}`)}
        disabled={readOnly}
        value={format[key]}
        onChange={(event) => {
          const chosen = values.find((value) => value === event.target.value)
          if (chosen !== undefined) onChange(change(chosen))
        }}
      >
        {values.map((value) => (
          <option key={value} value={value}>
            {options[value]}
          </option>
        ))}
      </Select>
    )
  }

  return (
    <div className={listStyles.form}>
      <div className={styles.fields}>
        <Select
          label={t('configure.accounting.file.start')}
          disabled={readOnly}
          value={habit ?? ''}
          onChange={(event) => onChange(withHabit(format, event.target.value as Habit))}
        >
          {habit === null && <option value="">{t('configure.accounting.file.ownFormat')}</option>}
          {(Object.keys(HABITS) as Habit[]).map((one) => (
            <option key={one} value={one}>
              {one === 'default' ? t('configure.accounting.file.international') : countryName(one, locale)}
            </option>
          ))}
        </Select>
        {choice('delimiter', { ';': text('semicolon'), ',': text('comma'), '\t': text('tab') })}
        {choice('decimal', { '.': '57.82', ',': '57,82' })}
        {choice('dates', DATES)}
        {choice('amounts', { 'debit-credit': text('debitCredit'), signed: text('signed') }, (amounts) =>
          withAmounts(format, amounts),
        )}
        {choice('encoding', { 'utf-8-bom': text('excel'), 'utf-8': 'UTF-8', 'windows-1252': 'Windows-1252' })}
      </div>
      <Preview {...preview} lines={(entry) => csvText(entry, format)}>
        {!readOnly && (
          <TextButton onClick={() => setOpen(true)}>{t('configure.accounting.file.columnsButton')}</TextButton>
        )}
      </Preview>
      <Dialog
        open={isOpen}
        onClose={() => setOpen(false)}
        title={t('configure.accounting.file.columnsTitle')}
        description={t('configure.accounting.file.columnsText')}
        actions={<Button onClick={() => setOpen(false)}>{t('configure.accounting.file.showPreview')}</Button>}
      >
        <div>
          {OPTIONAL_COLUMNS.map((field) => (
            <Checkbox
              key={field}
              label={t(`configure.accounting.file.columns.${field}`)}
              checked={hasColumn(format, field)}
              onChange={(event) => onChange(toggleColumn(format, field, event.target.checked))}
            />
          ))}
        </div>
      </Dialog>
    </div>
  )
}
