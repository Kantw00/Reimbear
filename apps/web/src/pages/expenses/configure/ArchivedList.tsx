import { Table, type TableColumn } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './configure.module.css'
import { TextButton } from './TextButton.tsx'

type ArchivedListProps<Row> = {
  caption: string
  /** The heading of the column of the names. */
  header: string
  rows: Row[]
  /** What the list says beside the name. */
  columns?: TableColumn<Row>[]
  /** One of them still needs something, so the list starts open. */
  open?: boolean
  onChange?: ((row: Row) => void) | undefined
  /** Absent for someone who may only read. */
  onUseAgain?: ((row: Row) => void) | undefined
}

/** What is no longer offered, folded under its number. Nothing is ever deleted: what was sent still uses it. */
export function ArchivedList<Row extends { id: string; name: string }>({
  caption,
  header,
  rows,
  columns = [],
  open = false,
  onChange,
  onUseAgain,
}: ArchivedListProps<Row>) {
  const { t } = useTranslation()
  if (rows.length === 0) return null
  const count = t('configure.parts.archivedCount', { count: rows.length })
  return (
    <details className={styles.archived} open={open}>
      <summary>{count}</summary>
      <Table
        className={styles.list}
        caption={`${caption}: ${count}`}
        hideCaption
        rows={rows}
        rowKey={({ id }) => id}
        columns={[
          { id: 'name', header, cell: ({ name }) => <Clip>{name}</Clip> },
          ...columns,
          ...(onChange || onUseAgain
            ? [
                {
                  id: 'action',
                  header: t('configure.parts.change'),
                  align: 'end' as const,
                  cell: (row: Row) => (
                    <span className={styles.actions}>
                      {onChange && (
                        <TextButton
                          aria-label={t('configure.parts.changeOf', { name: row.name })}
                          onClick={() => onChange(row)}
                        >
                          {t('configure.parts.change')}
                        </TextButton>
                      )}
                      {onUseAgain && (
                        <TextButton
                          aria-label={t('configure.parts.useAgainOf', { name: row.name })}
                          onClick={() => onUseAgain(row)}
                        >
                          {t('configure.parts.useAgain')}
                        </TextButton>
                      )}
                    </span>
                  ),
                },
              ]
            : []),
        ]}
      />
    </details>
  )
}

/** A text that keeps to its line. */
export function Clip({ children }: { children: string }) {
  return (
    <span className={styles.clip} title={children}>
      {children}
    </span>
  )
}
