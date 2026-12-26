import { Badge } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import type { Company, Person } from './company.ts'
import styles from './People.module.css'
import { useWords } from './useWords.ts'

type ApproverNoteProps = {
  approver: Person
  company: Company
  /** The day it is where the company is, written YYYY-MM-DD. */
  today: string
}

/** The absences that concern someone who approves: their own, and those in which they stand in for another. */
export function ApproverNote({ approver, company, today: now }: ApproverNoteProps) {
  const { t } = useTranslation()
  const { day } = useWords()
  // Days written YYYY-MM-DD sort as texts.
  const away = approver.substitute && approver.substitute.until >= now ? approver.substitute : null
  const substitute = company.people.find(({ id }) => id === away?.userId)
  const absent = company.people.filter(
    (one) => one.substitute?.userId === approver.id && one.substitute.until >= now && one.id !== approver.id,
  )
  return (
    <>
      {away && substitute && (
        <p className={styles.away}>
          <Badge tone="accent">
            {t(away.from <= now ? 'notices.people.list.awayNow' : 'notices.people.list.away')}
          </Badge>
          <span>
            {t('notices.people.list.awayDates', {
              from: day(away.from),
              until: day(away.until),
              name: substitute.name,
            })}
          </span>
        </p>
      )}
      {absent.map((one) => (
        <p key={one.id} className={styles.away}>
          {t('notices.people.list.standsIn', {
            name: one.name,
            from: day(one.substitute?.from ?? now),
            until: day(one.substitute?.until ?? now),
          })}
        </p>
      ))}
    </>
  )
}
