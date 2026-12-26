import type { ReactNode } from 'react'
import { classNames } from '../classNames.ts'
import styles from './Table.module.css'

export type TableColumn<Row> = {
  id: string
  /** The heading of the column. On a narrow screen it is shown beside each value. */
  header: string
  cell: (row: Row) => ReactNode
  /** `end` for amounts and other figures, so that they line up. */
  align?: 'end'
  /** What the last row shows in this column, such as "Total" or a sum. */
  footer?: ReactNode
}

type TableProps<Row> = {
  /** What the table lists. It names the table for screen readers. */
  caption: string
  /** Keeps the caption for screen readers only, under a heading that already says it. */
  hideCaption?: boolean
  /** The first column names each row. */
  columns: TableColumn<Row>[]
  rows: Row[]
  rowKey: (row: Row) => string
  /** The row whose details are shown elsewhere on the screen. */
  selectedKey?: string | undefined
  className?: string | undefined
}

/**
 * A table of rows that all have the same columns. Figures are of equal width. Where the table has less room than
 * its columns need, each row becomes a block that lists its values under the name of the row.
 */
export function Table<Row>({
  caption,
  hideCaption = false,
  columns,
  rows,
  rowKey,
  selectedKey,
  className,
}: TableProps<Row>) {
  const hasFooter = columns.some((column) => column.footer !== undefined)

  function cells(content: (column: TableColumn<Row>) => ReactNode) {
    return columns.map((column, index) => {
      const value = content(column)
      if (index === 0) {
        return (
          <th key={column.id} scope="row" className={styles.rowName}>
            {value}
          </th>
        )
      }
      const empty = value === undefined || value === null || value === ''
      return (
        <td key={column.id} className={styles.cell} data-align={column.align} data-empty={empty || undefined}>
          {!empty && (
            // Screen readers get the name of the column from the heading of the table.
            <span className={styles.columnName} aria-hidden="true">
              {column.header}
            </span>
          )}
          {value}
        </td>
      )
    })
  }

  return (
    <div className={classNames(styles.wrap, className)}>
      <table className={styles.table}>
        <caption className={hideCaption ? styles.hiddenCaption : styles.caption}>{caption}</caption>
        <thead className={styles.head}>
          <tr>
            {columns.map((column) => (
              <th key={column.id} scope="col" className={styles.heading} data-align={column.align}>
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const key = rowKey(row)
            return (
              <tr key={key} className={styles.row} aria-current={key === selectedKey ? 'true' : undefined}>
                {cells((column) => column.cell(row))}
              </tr>
            )
          })}
        </tbody>
        {hasFooter && (
          <tfoot>
            <tr className={classNames(styles.row, styles.footer)}>{cells((column) => column.footer)}</tr>
          </tfoot>
        )}
      </table>
    </div>
  )
}
