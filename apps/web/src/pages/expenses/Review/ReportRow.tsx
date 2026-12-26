import { formatFigures } from '@reimbear/core'
import { generatePath, Link } from 'react-router'
import { useErrorText } from '../../../api/errors.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { VisuallyHidden } from '../../../components/index.ts'
import { writeDay } from '../../../i18n/days.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { WarningIcon } from '../../../icons/index.ts'
import styles from './Review.module.css'
import { type Group, isCut } from './reviewData.ts'
import { NOT_ALL_SEEN } from './seen.ts'

/** The columns of the table. A row that is not one of an expense spans them. */
export const COLUMN_COUNT = 8

type ReportRowProps = {
  group: Group
  currency: string
  ticked: boolean
  /** Null where nothing is chosen any more. */
  onTick: ((on: boolean) => void) | null
  /** Null where it cannot be reversed. */
  onReverse: (() => void) | null
}

/** The line of a report above its expenses, or of an expense that was sent on its own. */
export function ReportRow({ group: { report, owner }, currency, ticked, onTick, onReverse }: ReportRowProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { id, title, single, submittedAt, reversesId } = report

  function sentBy(): string {
    if (reversesId !== null) return t('accounting.review.reversalOf', { name: owner })
    const day = submittedAt === null ? '' : writeDay(submittedAt, locale)
    return t(single ? 'accounting.review.sentAlone' : 'accounting.review.sentOn', { name: owner, day })
  }

  return (
    <tr className={styles.group} data-row={id} data-report={id}>
      <td>
        {onTick && (
          <input
            type="checkbox"
            data-stop="select"
            tabIndex={-1}
            aria-label={t('accounting.review.select', { name: title })}
            checked={ticked}
            onChange={(event) => onTick(event.target.checked)}
          />
        )}
      </td>
      <th scope="rowgroup" colSpan={5}>
        <div className={styles.groupName}>
          <Link data-stop="text" tabIndex={-1} title={title} to={generatePath(EXPENSE_PATHS.report, { id })}>
            {title}
          </Link>
          <span className={styles.sentBy}>{sentBy()}</span>
          {onReverse && (
            <button type="button" data-stop="reverse" tabIndex={-1} className={styles.link} onClick={onReverse}>
              {t('accounting.review.reverse')}
              <VisuallyHidden>: {title}</VisuallyHidden>
            </button>
          )}
        </div>
      </th>
      <td data-end data-stop="amount" tabIndex={-1}>
        {formatFigures(report.amount, currency, locale)}
      </td>
      <td className={styles.icons} />
    </tr>
  )
}

type ReportNoteProps = {
  group: Group
  /** Only the expenses of some days are shown. */
  isPeriod: boolean
  /** Whether other pages hold a part of the report. */
  startsBefore: boolean
  goesOn: boolean
  /** The page could not find out whether the next one holds the rest. */
  isRestUnknown: boolean
  /** The code that kept it from being completed or sent back: one of the server, or `NOT_ALL_SEEN`. */
  refusal: string | undefined
}

/** Under the line of a report: that it is cut in two, or why it is still here. */
export function ReportNote({ group, isPeriod, startsBefore, goesOn, isRestUnknown, refusal }: ReportNoteProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const isPart = isCut(group)

  function why(code: string): string {
    if (code === NOT_ALL_SEEN) return t('accounting.review.notAllSeen')
    return code === 'CHANGED_MEANWHILE' ? t('accounting.review.reportChanged') : errorText(code)
  }

  if (!isPart && refusal === undefined) return null
  return (
    <tr className={styles.note}>
      <td colSpan={COLUMN_COUNT}>
        {isPart && (
          <p>
            {t('accounting.review.partHere', { shown: group.expenses.length, all: group.report.expenses })}
            {isPeriod && ` ${t('accounting.review.partOfPeriod')}`}
          </p>
        )}
        {startsBefore && <p>{t('accounting.review.startsBefore')}</p>}
        {goesOn && <p>{t('accounting.review.goesOn')}</p>}
        {isRestUnknown && <p>{t('accounting.review.restUnknown')}</p>}
        {refusal !== undefined && (
          <p className={styles.refusal}>
            <WarningIcon size={15} />
            <span>{why(refusal)}</span>
          </p>
        )}
      </td>
    </tr>
  )
}
