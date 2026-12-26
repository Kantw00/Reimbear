import { useId, useState } from 'react'
import { Alert, Avatar, Button, Select } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { PeopleIcon } from '../../../icons/index.ts'
import { Choices } from './Choices.tsx'
import {
  approversOf,
  type Company,
  type Decision,
  decisionsOf,
  enterTeam,
  giveManager,
  giveTeamManager,
  managerOf,
  teamOf,
  teamsToEnter,
} from './company.ts'
import styles from './People.module.css'
import { type Save, useSaving } from './useSaving.ts'

type Chosen = Readonly<Record<string, string>>

/** The company once the choices are made. A choice that is no longer possible is left out. */
function afterChoices(company: Company, decisions: readonly Decision[], chosen: Chosen): Company {
  return decisions.reduce((all, one) => {
    const id = chosen[one.id]
    if (!id) return all
    if (one.kind === 'team') return giveTeamManager(all, one.id, id)
    return teamsToEnter(one.person, company).length > 0 ? enterTeam(all, [one.id], id) : giveManager(all, [one.id], id)
  }, company)
}

/**
 * Teams without a manager who can approve, and people without either. Anyone who approves can take what they send, so
 * each one may think another does.
 */
export function Decisions({ company, onSave }: { company: Company; onSave: Save }) {
  const { t } = useTranslation()
  const title = useId()
  const [chosen, setChosen] = useState<Chosen>({})
  const { saving, refusal, save } = useSaving({ onSave, onClose: () => setChosen({}) })
  const decisions = decisionsOf(company)
  if (decisions.length === 0) return null
  const count = decisions.filter(({ id }) => chosen[id]).length

  return (
    <section className={styles.first} aria-labelledby={title}>
      <div className={styles.words}>
        <h2 id={title}>
          <Heading decisions={decisions} />
        </h2>
        <p>{t('notices.people.open.text')}</p>
      </div>
      <ul className={styles.unset}>
        {decisions.map((one) => (
          <Row
            key={one.id}
            decision={one}
            company={company}
            chosen={chosen[one.id] ?? ''}
            onChoose={(id) => setChosen({ ...chosen, [one.id]: id })}
          />
        ))}
      </ul>
      {refusal && <Alert kind="danger">{refusal}</Alert>}
      <Button
        className={styles.save}
        disabled={count === 0}
        loading={saving}
        onClick={() => void save(afterChoices(company, decisions, chosen), t('notices.people.open.saved', { count }))}
      >
        {count === 0 ? t('notices.people.open.saveNone') : t('notices.people.open.save', { count })}
      </Button>
    </section>
  )
}

/** "1 team and 2 people have no manager" */
function Heading({ decisions }: { decisions: readonly Decision[] }) {
  const { t } = useTranslation()
  const teams = decisions.filter(({ kind }) => kind === 'team').length
  const people = decisions.length - teams
  if (teams === 0) return t('notices.people.open.titlePeople', { count: people })
  if (people === 0) return t('notices.people.open.titleTeams', { count: teams })
  return t('notices.people.open.titleBoth', {
    teams: t('notices.people.countTeams', { count: teams }),
    people: t('notices.people.count', { count: people }),
  })
}

type RowProps = { decision: Decision; company: Company; chosen: string; onChoose: (id: string) => void }

function Row({ decision, company, chosen, onChoose }: RowProps) {
  const { t } = useTranslation()
  const name = decision.kind === 'team' ? decision.team.name : decision.person.name
  const teams = decision.kind === 'person' ? teamsToEnter(decision.person, company) : []
  const byTeam = teams.length > 0
  const choices = byTeam ? teams : approversOf(company).filter(({ id }) => id !== decision.id)
  const manager = byTeam
    ? managerOf(
        teams.find(({ id }) => id === chosen),
        company,
      )
    : undefined

  function reason() {
    if (decision.kind === 'team') {
      const { managerName } = decision.team
      return managerName === null
        ? t('notices.people.open.noManager')
        : t('notices.people.open.goneManager', { name: managerName })
    }
    if (decision.person.ownManagerId !== null) return t('notices.people.open.goneOwn')
    const team = teamOf(decision.person, company)
    return team ? t('notices.people.open.leads', { team: team.name }) : t('notices.people.inNoTeam')
  }

  return (
    <li>
      {decision.kind === 'team' ? (
        <span className={styles.teamMark}>
          <PeopleIcon size={20} />
        </span>
      ) : (
        <Avatar name={name} size="small" decorative />
      )}
      <div className={styles.whoWaits}>
        <strong title={name}>{name}</strong>{' '}
        <span className={styles.small} title={reason()}>
          {reason()}
        </span>
      </div>
      {manager && (
        <span className={styles.small} title={manager.name}>
          {t('notices.people.approvesForTeam', { name: manager.name })}
        </span>
      )}
      <Select
        className={styles.manager}
        label={t(byTeam ? 'notices.people.open.teamOf' : 'notices.people.open.managerOf', { name })}
        hideLabel
        value={chosen}
        onChange={(event) => onChoose(event.target.value)}
      >
        <option value="">{t(byTeam ? 'notices.people.chooseTeam' : 'notices.people.chooseManager')}</option>
        <Choices of={choices} />
      </Select>
    </li>
  )
}
