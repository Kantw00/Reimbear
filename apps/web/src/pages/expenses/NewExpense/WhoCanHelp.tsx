import { Avatar } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import type { Expense } from './form.ts'
import styles from './WhoCanHelp.module.css'

/** So many administrators are named. More would be a list to choose from, and not an answer. */
const NAMED = 3

type WhoCanHelpProps = {
  /** Whether it is a limit that stops the expense, or another rule. */
  by: 'limit' | 'rule'
  ask: Expense['ask']
}

/** A rule that blocks says who can help, by name. */
export function WhoCanHelp({ by, ask }: WhoCanHelpProps) {
  const { t } = useTranslation()
  const people = [
    ...(ask?.manager ? [{ name: ask.manager, role: t('policy.form.help.manager') }] : []),
    ...(ask?.administrators ?? []).slice(0, NAMED).map((name) => ({ name, role: t('policy.form.help.administrator') })),
  ]
  return (
    <div className={styles.help}>
      <p>
        <strong>{t(`policy.form.help.${by}`)}</strong>
        {people.length > 0 && ` ${t('policy.form.help.ask', { count: people.length })}`}
      </p>
      {people.length > 0 && (
        <ul>
          {people.map(({ name, role }, index) => (
            // Two people can have one name, and the list does not change under the eyes of anybody.
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            <li key={index}>
              <Avatar name={name} size="small" decorative />
              <span>
                {name} <small>{role}</small>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
