import { useTranslation } from '../../../i18n/index.ts'
import { approverOf, approversOf, type Company, managerOf, type Team } from './company.ts'
import styles from './People.module.css'
import { useWords } from './useWords.ts'

/** What the change does to those who enter the team, before it is saved. */
export function Consequences({ team, ids, after }: { team: Team; ids: readonly string[]; after: Company }) {
  const { t } = useTranslation()
  const { listed } = useWords()
  const manager = managerOf(team, after)
  const entering = after.people.filter(({ id }) => ids.includes(id))
  const followers = entering.filter((one) => one.ownManagerId === null && approverOf(one, after)?.id === manager?.id)
  const kept = approversOf(after)
    .map((own) => ({ own, people: entering.filter(({ ownManagerId }) => ownManagerId === own.id) }))
    .filter(({ people }) => people.length > 0)
  return (
    <div className={styles.consequences} aria-live="polite">
      {manager && followers.length > 0 && (
        <p>{t('notices.people.after.follows', { manager: manager.name, people: listed(followers) })}</p>
      )}
      {kept.map(({ own, people }) => (
        <p key={own.id}>{t('notices.people.after.keeps', { people: listed(people), manager: own.name })}</p>
      ))}
    </div>
  )
}
