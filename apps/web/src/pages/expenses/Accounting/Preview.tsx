import { formatAmount } from '@reimbear/core'
import type { Entry } from '@reimbear/exports'
import { type ReactNode, useState } from 'react'
import { Badge, Select, Table } from '../../../components/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import listStyles from '../configure/configure.module.css'
import styles from './Accounting.module.css'
import type { Draft } from './draft.ts'
import { entryOf, examplesOf, MISSING } from './example.ts'

export type PreviewProps = {
  draft: Draft
  /** The company and the person that the example is about. */
  around: Parameters<typeof entryOf>[2]
  /** The lines of the file for an entry, or null when no file can hold it yet. */
  lines: (entry: Entry) => string | null
  children?: ReactNode
}

/** One expense, as it is booked and as it is written in the file: what an accountant checks before trusting it. */
export function Preview({ draft, around, lines, children }: PreviewProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const [index, setIndex] = useState(0)
  const examples = examplesOf(draft)
  const example = examples[index] ?? examples[0]
  if (example === undefined) return <p>{t('configure.accounting.preview.noCategory')}</p>
  const entry = entryOf(example, draft, around)
  const amount = (value: number) => (value === 0 ? '' : formatAmount(value, around.currency, locale))
  const file = lines(entry)
  return (
    <div className={styles.preview}>
      <div className={styles.previewTop}>
        <h3>{t('configure.accounting.preview.booked')}</h3>
        <Select
          label={t('configure.accounting.preview.example')}
          hideLabel
          className={styles.example}
          value={examples.indexOf(example)}
          onChange={(event) => setIndex(Number(event.target.value))}
        >
          {examples.map(({ row, gross }, position) => (
            <option key={row.id} value={position}>
              {t('configure.accounting.preview.exampleOf', { category: row.name, amount: amount(gross) })}
            </option>
          ))}
        </Select>
      </div>
      <Table
        className={listStyles.list}
        caption={t('configure.accounting.preview.booked')}
        hideCaption
        rows={entry.lines.map((line, position) => ({ ...line, key: String(position) }))}
        rowKey={({ key }) => key}
        columns={[
          {
            id: 'line',
            header: t('configure.accounting.preview.line'),
            cell: ({ kind }) => t(`configure.accounting.preview.${kind}`),
            footer: t('configure.accounting.preview.balanced'),
          },
          {
            id: 'account',
            header: t('configure.accounting.preview.account'),
            cell: ({ account, accountName }) =>
              account === MISSING || accountName === MISSING ? (
                <Badge tone="warning">{t('configure.categories.noAccount')}</Badge>
              ) : (
                `${account} ${accountName}`
              ),
            footer: '',
          },
          {
            id: 'debit',
            header: t('configure.accounting.preview.debit'),
            align: 'end',
            cell: ({ debit }) => amount(debit),
            footer: amount(example.gross),
          },
          {
            id: 'credit',
            header: t('configure.accounting.preview.credit'),
            align: 'end',
            cell: ({ credit }) => amount(credit),
            footer: amount(example.gross),
          },
        ]}
      />
      <div className={styles.previewTop}>
        <h3>{t('configure.accounting.preview.file')}</h3>
        {children}
      </div>
      {file === null ? (
        <p>{t('configure.accounting.preview.fecAccounts')}</p>
      ) : (
        // The lines are as long as in the file: this part scrolls sideways, also with the keyboard.
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a part that scrolls has to take the focus
        <section className={styles.file} aria-label={t('configure.accounting.preview.lines')} tabIndex={0}>
          <pre>{file}</pre>
        </section>
      )}
    </div>
  )
}
