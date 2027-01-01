import { Alert, Badge, Checkbox, Table, type TableColumn, TextField } from '../../../components/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { writePercent } from '../../../i18n/percent.ts'
import { Clip } from '../configure/ArchivedList.tsx'
import { Section } from '../configure/ConfigurePage.tsx'
import listStyles from '../configure/configure.module.css'
import { TextButton } from '../configure/TextButton.tsx'
import styles from './Accounting.module.css'
import { type Draft, type Row, type Wrong, withoutVat } from './draft.ts'

type DraftRow = Draft['rows'][number]

type CategoryAccountsProps = {
  draft: Draft
  /** The categories that claim VAT back without saying where it is booked. */
  missing: readonly DraftRow[]
  /** The accounts that a company of this country cannot use. */
  invalid: readonly string[]
  /** An archived category lacks an account that is saved, so the list of them starts open. */
  archivedLacks: boolean
  wrong: Wrong
  readOnly: boolean
  onRow: (ids: string[], part: Partial<Row>) => void
  onVatName: (account: string, name: string) => void
  onRegistered: (isRegistered: boolean) => void
}

const namesOf = (rows: readonly DraftRow[]) => rows.map(({ name }) => name).join(', ')

/** The accounts of the categories, one line each, typed in place. */
export function CategoryAccounts({
  draft,
  missing,
  invalid,
  archivedLacks,
  wrong,
  readOnly,
  onRow,
  onVatName,
  onRegistered,
}: CategoryAccountsProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { rows, vatRegistered, asPrinted } = draft
  const vatAccounts = asPrinted
    ? []
    : [...new Set(rows.map(({ vatAccount }) => vatAccount.trim()))].filter((one) => one !== '')
  const [firstVatAccount] = vatAccounts
  const others = firstVatAccount === undefined ? [] : withoutVat(draft, firstVatAccount)
  const archived = rows.filter((row) => row.archived)
  const archivedCount = t('configure.parts.archivedCount', { count: archived.length })

  const cell = (
    row: DraftRow,
    field: keyof Row,
    label: string,
    className: string | undefined,
    placeholder?: string,
  ) => (
    <input
      className={`${styles.cell} ${className}`}
      aria-label={label}
      aria-invalid={
        (field === 'share'
          ? wrong.shares.includes(row)
          : field !== 'vatAccount' && wrong.emptied.includes(row) && row[field].trim() === '') || undefined
      }
      inputMode={field === 'share' ? 'numeric' : undefined}
      maxLength={field === 'accountName' ? 100 : field === 'share' ? 3 : 50}
      placeholder={placeholder}
      title={row[field]}
      value={row[field]}
      onChange={(event) => onRow([row.id], { [field]: event.target.value })}
    />
  )

  /** Where the VAT goes that is claimed back, and how much of it. */
  const vatColumns: TableColumn<DraftRow>[] = [
    {
      id: 'vat',
      header: t('configure.accounting.accounts.vat'),
      cell: (row) =>
        readOnly
          ? row.vatAccount
          : cell(
              row,
              'vatAccount',
              t('configure.accounting.accounts.vatOf', { category: row.name }),
              styles.number,
              t('configure.accounting.accounts.number'),
            ),
    },
    {
      id: 'share',
      header: t('configure.accounting.accounts.share'),
      align: 'end',
      cell: (row) =>
        readOnly ? (
          writePercent(Number(row.share) * 100, locale)
        ) : (
          <span className={styles.percent}>
            {cell(row, 'share', t('configure.accounting.accounts.shareOf', { category: row.name }), styles.share)}%
          </span>
        ),
    },
  ]

  const accountsTable = (caption: string, shown: DraftRow[]) => (
    <Table
      className={`${listStyles.list} ${styles.accounts}`}
      caption={caption}
      hideCaption
      rows={shown}
      rowKey={({ id }) => id}
      columns={[
        { id: 'name', header: t('configure.accounting.accounts.category'), cell: ({ name }) => <Clip>{name}</Clip> },
        {
          id: 'account',
          header: t('configure.accounting.accounts.expense'),
          cell: (row) =>
            readOnly ? (
              <BookedOn row={row} />
            ) : (
              <span className={styles.pair}>
                {cell(
                  row,
                  'account',
                  t('configure.accounting.accounts.expenseOf', { category: row.name }),
                  styles.number,
                  t('configure.accounting.accounts.number'),
                )}
                {cell(
                  row,
                  'accountName',
                  t('configure.accounting.accounts.nameOf', { category: row.name }),
                  styles.name,
                  t('configure.accounting.accounts.name'),
                )}
              </span>
            ),
        },
        ...(asPrinted ? [] : vatColumns),
      ]}
    />
  )

  return (
    <Section
      id="accounts"
      title={t('configure.accounting.accounts.title')}
      text={t(asPrinted ? 'configure.accounting.accounts.textPrinted' : 'configure.accounting.accounts.text')}
    >
      {(wrong.emptied.length > 0 || wrong.shares.length > 0) && (
        <Alert kind="danger">
          {wrong.emptied.length > 0 && (
            <p>{t('configure.accounting.accounts.inUse', { categories: namesOf(wrong.emptied) })}</p>
          )}
          {wrong.shares.length > 0 && (
            <p>{t('configure.accounting.accounts.shareWrong', { categories: namesOf(wrong.shares) })}</p>
          )}
        </Alert>
      )}
      {!asPrinted && (
        <Checkbox
          label={t('configure.accounting.accounts.registered')}
          hint={t('configure.accounting.accounts.registeredHint')}
          checked={vatRegistered}
          disabled={readOnly}
          onChange={(event) => onRegistered(event.target.checked)}
        />
      )}
      {accountsTable(
        t('configure.accounting.accounts.title'),
        rows.filter((row) => !row.archived),
      )}
      {archived.length > 0 && (
        <details className={listStyles.archived} open={archivedLacks}>
          <summary>{archivedCount}</summary>
          <p className={listStyles.muted}>{t('configure.accounting.accounts.archivedText')}</p>
          {accountsTable(`${t('configure.accounting.accounts.title')}: ${archivedCount}`, archived)}
        </details>
      )}
      <div className={styles.vatNames}>
        {vatAccounts.map((account) => (
          <TextField
            key={account}
            label={t('configure.accounting.accounts.vatName', { account })}
            maxLength={100}
            disabled={readOnly}
            value={draft.vatNames[account] ?? ''}
            onChange={(event) => onVatName(account, event.target.value)}
          />
        ))}
        {!readOnly && firstVatAccount !== undefined && others.length > 0 && (
          <TextButton
            onClick={() =>
              onRow(
                others.map(({ id }) => id),
                { vatAccount: firstVatAccount },
              )
            }
          >
            {t('configure.accounting.accounts.useFor', {
              account: firstVatAccount,
              count: others.length,
            })}
          </TextButton>
        )}
      </div>
      {missing.length > 0 && (
        <p className={listStyles.warning}>
          <Badge tone="warning">{t('configure.accounting.accounts.vatMissing')}</Badge>
          <span>{t('configure.accounting.accounts.vatMissingText', { categories: namesOf(missing) })}</span>
        </p>
      )}
      {invalid.length > 0 && (
        <p className={listStyles.warning}>
          <Badge tone="warning">{t('configure.accounting.accounts.french')}</Badge>
          <span>{t('configure.accounting.accounts.frenchText', { accounts: invalid.join(', ') })}</span>
        </p>
      )}
    </Section>
  )
}

function BookedOn({ row: { account, accountName } }: { row: DraftRow }) {
  const { t } = useTranslation()
  if (account === '' || accountName === '') {
    return <Badge tone="warning">{t('configure.categories.noAccount')}</Badge>
  }
  return <Clip>{`${account} ${accountName}`}</Clip>
}
