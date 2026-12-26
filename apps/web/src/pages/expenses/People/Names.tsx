import { useTranslation } from '../../../i18n/index.ts'
import { type Company, ownApproverOf, type Person, teamOf } from './company.ts'
import styles from './People.module.css'
import { TextButton } from './TextButton.tsx'

type NamesProps = {
  people: readonly Person[]
  company: Company
  onOpen: (person: Person) => void
  /** Gives a person the manager of their team again. Without it, nothing is said of who approves. */
  onTakeBack?: (person: Person) => void
}

/** The people of a team. A manager of their own is said beside the name, and taken back there. */
export function Names({ people, company, onOpen, onTakeBack }: NamesProps) {
  const { t } = useTranslation()
  return (
    <ul className={styles.names}>
      {people.map((person) => {
        const { id, name, roles } = person
        const team = teamOf(person, company)
        const others = roles.filter((role) => role !== 'employee').map((role) => t(`notices.people.roles.${role}`))
        // The head of the team already says who approves for its manager, who cannot do without another one.
        const own = onTakeBack && team?.managerId !== id ? ownApproverOf(person, company) : undefined
        return (
          <li key={id} className={own && styles.hasOwn}>
            <button type="button" className={styles.name} onClick={() => onOpen(person)}>
              <span className={styles.nameText} title={name}>
                {name}
              </span>
              {others.length > 0 && (
                <span className={styles.small} title={others.join(', ')}>
                  {' '}
                  {others.join(', ')}
                </span>
              )}
            </button>
            {own && (
              <span className={styles.own}>
                <span title={own.name}>{t('notices.people.list.approves', { name: own.name })}</span>{' '}
                {team?.managerId != null && (
                  <TextButton
                    aria-label={t('notices.people.list.useTeamFor', { name })}
                    onClick={() => onTakeBack?.(person)}
                  >
                    {t('notices.people.list.useTeam')}
                  </TextButton>
                )}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
