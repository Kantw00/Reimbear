import { type AmountSubject, amountFor } from '@reimbear/core'
import { useContext } from 'react'
import { VisuallyHidden } from '../../../components/index.ts'
import { limitParts } from '../../../expenses/limits.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { CompanyCountry } from '../../../i18n/locale.ts'
import styles from './Always.module.css'
import { MEAL_SUBJECTS, type PolicySheet, policyOf } from './policyRoutes.ts'

const COLUMNS = { breakfast: 'breakfast', lunch: 'lunch', dinner: 'dinner', day: 'whole' } as const
/** With longer figures, such as 15,000, the whole table is wider than a phone. */
const MOST_IN_COLUMNS = 5

/**
 * What each meal may cost, by country. Each cell has the amount that counts there, also when it is that of everywhere or
 * of the team, so that nobody has to look in a second line.
 */
export function MealTable({ sheet }: { sheet: PolicySheet }) {
  const { t } = useTranslation()
  const locale = useLocale()
  const company = useContext(CompanyCountry)
  const { currency, team, rules } = sheet
  const policy = policyOf(sheet)
  const nameOf = (country: string) => new Intl.DisplayNames(locale, { type: 'region' }).of(country) ?? country

  const isMeal = (subject: string): subject is AmountSubject => MEAL_SUBJECTS.some((each) => each === subject)
  const own = [...policy.amounts, ...policy.exceptions].flatMap((each) =>
    isMeal(each.subject) && 'country' in each && each.country !== null ? [each.country] : [],
  )
  const home = rules.city?.country ?? company
  const isHomeOwn = home !== null && own.includes(home)
  const abroad = [...new Set(own)]
    .filter((country) => country !== home)
    .toSorted((one, other) => nameOf(one).localeCompare(nameOf(other), locale))
  const first = home === null ? [] : [{ country: home, name: nameOf(home), isElsewhere: !isHomeOwn }]
  const everywhere = { country: null, name: t('policy.page.elsewhere'), isElsewhere: false }
  const rows = [
    ...first,
    ...abroad.map((country) => ({ country, name: nameOf(country), isElsewhere: false })),
    ...(isHomeOwn || home === null ? [everywhere] : []),
  ]
    .map((row) => ({
      ...row,
      cells: MEAL_SUBJECTS.map((subject) => ({
        subject,
        found: amountFor(policy, subject, { country: row.country, city: null, cityId: null }),
      })),
    }))
    .filter(({ cells }) => cells.some(({ found }) => found !== null))
  const shown = MEAL_SUBJECTS.filter((subject) =>
    rows.some(({ cells }) => cells.some((cell) => cell.subject === subject && cell.found !== null)),
  )
  const figuresOf = (amount: number) => limitParts(amount, currency, locale).figures
  const found = rows.flatMap(({ cells }) => cells.flatMap((cell) => cell.found ?? []))
  const hasLong = found.some(({ amount }) => figuresOf(amount).length > MOST_IN_COLUMNS)
  return (
    <>
      <table className={styles.meals} data-long={hasLong || undefined}>
        <caption>{t('policy.page.meals.caption')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('policy.page.meals.country')}</th>
            {shown.map((subject) => (
              <th key={subject} scope="col">
                {t(`policy.page.line.${COLUMNS[subject]}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ country, name, isElsewhere, cells }) => (
            <tr key={country ?? 'elsewhere'}>
              <th scope="row">
                {name}
                {isElsewhere && <small> {t('policy.page.meals.andElsewhere')}</small>}
              </th>
              {cells
                .filter(({ subject }) => shown.includes(subject))
                .map(({ subject, found }) => (
                  <td key={subject} data-day={subject === 'day' || undefined}>
                    {/* Shown where the row is a block, and the heads of the columns are not. */}
                    <span className={styles.column} aria-hidden="true">
                      {t(`policy.page.line.${COLUMNS[subject]}`)}
                    </span>
                    {found ? (
                      figuresOf(found.amount)
                    ) : (
                      <>
                        <span aria-hidden="true">–</span>
                        <VisuallyHidden>{t('policy.page.meals.noAmount')}</VisuallyHidden>
                      </>
                    )}
                  </td>
                ))}
            </tr>
          ))}
        </tbody>
      </table>
      {team && found.some(({ isOfTeam }) => isOfTeam) && (
        <p className={styles.note}>{t('policy.page.slip.teamAmounts', { team: team.name })}</p>
      )}
    </>
  )
}
