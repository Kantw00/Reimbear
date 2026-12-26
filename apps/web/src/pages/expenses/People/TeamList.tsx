import { useId, useState } from 'react'
import { useCompanyToday } from '../../../api/useCompanyCountry.ts'
import { Avatar, Menu, TextField } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { ApproverNote } from './ApproverNote.tsx'
import {
  approverOf,
  type Company,
  giveManager,
  managerOf,
  membersOf,
  type Person,
  receiveNewcomers,
  type Team,
  teamOf,
} from './company.ts'
import { Names } from './Names.tsx'
import styles from './People.module.css'
import { PersonDialog } from './PersonDialog.tsx'
import { ArchiveDialog, RenameDialog, TeamManagerDialog } from './TeamDialogs.tsx'
import type { Save } from './useSaving.ts'
import { useWords } from './useWords.ts'

const DIALOGS = { rename: RenameDialog, manager: TeamManagerDialog, archive: ArchiveDialog }

/** The dialog on show. It is about what the company holds now, which can change while it is open. */
type Open = { what: keyof typeof DIALOGS | 'person'; id: string }

type TeamListProps = {
  company: Company
  onSave: Save
  /** Saves a change that has no dialog, and says so when it is refused. */
  onSaveNow: (after: Company, message: string) => void
  /** Opens the page on which people leave this team, or enter it. */
  onMove: (teamId: string) => void
}

/** Each team with who approves for it and its people, then those who are in no team. */
export function TeamList({ company, onSave, onSaveNow, onMove }: TeamListProps) {
  const { t } = useTranslation()
  const today = useCompanyToday()
  const title = useId()
  const looseTitle = useId()
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState<Open | null>(null)
  const wanted = search.trim().toLowerCase()
  const isFound = ({ name }: Person) => name.toLowerCase().includes(wanted)
  const { teams, people } = company
  // Those without a team and without a manager wait above, for a decision.
  const loose = people.filter((one) => one.teamId === null && approverOf(one, company) && isFound(one))
  const isNobodyFound = loose.length === 0 && !people.some((one) => one.teamId !== null && isFound(one))

  const form = { company, onSave, onClose: () => setOpen(null) }
  const names = {
    company,
    onOpen: ({ id }: Person) => setOpen({ what: 'person', id }),
    onTakeBack: (person: Person) => {
      const manager = managerOf(teamOf(person, company), company)?.name ?? ''
      onSaveNow(giveManager(company, [person.id], null), t('notices.people.list.again', { manager, name: person.name }))
    },
  }
  const team = teams.find(({ id }) => id === open?.id)
  const person = people.find(({ id }) => id === open?.id)
  const TeamDialog = open && open.what !== 'person' ? DIALOGS[open.what] : null

  return (
    <section className={styles.section} aria-labelledby={title}>
      <div className={styles.sectionHeading}>
        <div className={styles.words}>
          <h2 id={title}>{t('notices.people.countTeams', { count: teams.length })}</h2>
          <p className={styles.muted}>
            {t('notices.people.list.help')}
            {!teams.some(({ newcomers }) => newcomers) && ` ${t('notices.people.list.noNewcomers')}`}
          </p>
        </div>
        {people.length > 20 && (
          <TextField
            label={t('notices.people.find')}
            type="search"
            className={styles.search}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        )}
      </div>
      {wanted !== '' && isNobodyFound && <p>{t('notices.people.list.notFound', { name: search.trim() })}</p>}
      {teams.map((one) => {
        const shown = membersOf(one.id, company).filter(isFound)
        if (wanted !== '' && shown.length === 0) return null
        return (
          <section key={one.id} className={styles.team} aria-labelledby={`team-${one.id}`}>
            <TeamHead
              team={one}
              company={company}
              today={today}
              onOpen={(what) => setOpen({ what, id: one.id })}
              onMove={() => onMove(one.id)}
              onReceive={() =>
                onSaveNow(receiveNewcomers(company, one.id), t('notices.people.list.newcomersNow', { team: one.name }))
              }
            />
            {shown.length === 0 ? (
              <p className={styles.muted}>{t('notices.people.list.emptyTeam')}</p>
            ) : (
              <Names people={shown} {...names} />
            )}
          </section>
        )
      })}
      {loose.length > 0 && (
        <section className={styles.team} aria-labelledby={looseTitle}>
          <div className={styles.head}>
            <h3 id={looseTitle}>{t('notices.people.inNoTeam')}</h3>
            <p className={styles.small}>{t('notices.people.list.ownManagers')}</p>
          </div>
          <Names people={loose} {...names} />
        </section>
      )}
      {TeamDialog && team && <TeamDialog {...form} team={team} />}
      {open?.what === 'person' && person && <PersonDialog {...form} person={person} />}
    </section>
  )
}

type TeamHeadProps = {
  team: Team
  company: Company
  /** The day it is where the company is. */
  today: string
  onOpen: (what: keyof typeof DIALOGS) => void
  onMove: () => void
  onReceive: () => void
}

/** The name of a team, who approves for it, and what can be changed. */
function TeamHead({ team, company, today, onOpen, onMove, onReceive }: TeamHeadProps) {
  const { t } = useTranslation()
  const { countPeople } = useWords()
  const people = membersOf(team.id, company)
  const manager = managerOf(team, company)
  return (
    <div className={styles.head}>
      <div className={styles.title}>
        <div>
          <h3 id={`team-${team.id}`}>{team.name}</h3>
          <span className={styles.small}>
            {people.length === 0 ? t('notices.people.list.empty') : countPeople(people.length)}
          </span>
        </div>
        <Menu
          button={t('notices.people.menu.button')}
          label={t('notices.people.menu.label', { team: team.name })}
          align="end"
          className={styles.menu}
          items={[
            { id: 'manager', label: t('notices.people.menu.manager'), onSelect: () => onOpen('manager') },
            { id: 'move', label: t('notices.people.menu.move'), onSelect: onMove },
            ...(team.newcomers
              ? []
              : [{ id: 'receive', label: t('notices.people.menu.receive'), onSelect: onReceive }]),
            { id: 'rename', label: t('notices.people.menu.rename'), onSelect: () => onOpen('rename') },
            { id: 'archive', label: t('notices.people.menu.archive'), onSelect: () => onOpen('archive') },
          ]}
        />
      </div>
      {manager ? (
        <div className={styles.approver}>
          <Avatar name={manager.name} decorative />
          <div className={styles.who}>
            <strong>{manager.name}</strong>
            <span className={styles.small}>{t('notices.people.list.approvesForTeam')}</span>
            <ApproverNote approver={manager} company={company} today={today} />
            {people.includes(manager) && <OwnExpenses of={manager} company={company} />}
          </div>
        </div>
      ) : (
        <p className={styles.small}>{t('notices.people.list.nobody')}</p>
      )}
      {team.newcomers && <p className={styles.newcomers}>{t('notices.people.list.newcomers')}</p>}
    </div>
  )
}

/** Nobody approves their own expenses, so the manager of a team needs somebody else. */
function OwnExpenses({ of: { name }, of, company }: { of: Person; company: Company }) {
  const { t } = useTranslation()
  const own = approverOf(of, company)
  return (
    <p className={styles.note}>
      {own ? t('notices.people.list.ownGoTo', { name, manager: own.name }) : t('notices.people.list.ownOpen', { name })}
    </p>
  )
}
