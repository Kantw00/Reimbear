import { useId, useState } from 'react'
import { Alert, Checkbox, Select, TextField } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { Choices } from './Choices.tsx'
import {
  approverOf,
  approversOf,
  archiveTeam,
  type Company,
  chargesOf,
  enterTeam,
  giveTeamManager,
  isNameTaken,
  managerOf,
  membersOf,
  type Person,
  renameTeam,
  replaceManager,
  type Team,
} from './company.ts'
import { FormDialog, NoOtherManager } from './FormDialog.tsx'
import styles from './People.module.css'
import { useNameProblem } from './useNameProblem.ts'
import { type FormProps, useSaving } from './useSaving.ts'
import { useWords } from './useWords.ts'

type TeamDialogProps = FormProps & { team: Team }

export function RenameDialog({ company, team, ...form }: TeamDialogProps) {
  const { t } = useTranslation()
  const { saving, code, refusal, save, forget } = useSaving(form)
  const [name, setName] = useState(team.name)
  const [asked, setAsked] = useState(false)
  const wrong = useNameProblem(name, isNameTaken(name, company, team.id) || code === 'NAME_TAKEN')
  return (
    <FormDialog
      title={t('notices.people.rename.title', { team: team.name })}
      action={t('notices.people.rename.action')}
      saving={saving}
      refusal={code === 'NAME_TAKEN' ? undefined : refusal}
      onClose={form.onClose}
      onSubmit={() => {
        setAsked(true)
        if (wrong === undefined) void save(renameTeam(company, team.id, name.trim()), t('notices.people.rename.saved'))
      }}
    >
      <TextField
        label={t('notices.people.name')}
        autoComplete="off"
        maxLength={100}
        value={name}
        error={asked ? wrong : undefined}
        onChange={(event) => {
          setName(event.target.value)
          forget()
        }}
      />
    </FormDialog>
  )
}

export function TeamManagerDialog({ company, team, ...form }: TeamDialogProps) {
  const { t } = useTranslation()
  const { joined, countPeople } = useWords()
  const { saving, refusal, save } = useSaving(form)
  const choices = approversOf(company).filter(({ id }) => id !== team.managerId)
  const [picked, setPicked] = useState('')
  const [everything, setEverything] = useState(false)
  const listTitle = useId()
  // The first one, until the person chooses, and again when the chosen one may no longer approve.
  const next = choices.find(({ id }) => id === picked) ?? choices[0]
  const now = managerOf(team, company)
  const charges = now && chargesOf(now.id, company)
  const otherTeams = charges?.teams.filter(({ id }) => id !== team.id) ?? []
  const people = charges?.people ?? []
  // Nothing else can be given when all that is left is the new manager's own expenses.
  const more = otherTeams.length > 0 || people.some(({ id }) => id !== next?.id)

  const title = t('notices.people.teamManager.title', { team: team.name })
  const description = now
    ? t('notices.people.teamManager.now', { name: now.name })
    : t('notices.people.teamManager.nobody')
  const action = t('notices.people.teamManager.action')
  if (!next) {
    return (
      <FormDialog
        {...{ title, description, action, saving }}
        disabled
        onClose={form.onClose}
        onSubmit={() => undefined}
      >
        <NoOtherManager />
      </FormDialog>
    )
  }

  const all = now !== undefined && more && everything
  const after = all ? replaceManager(company, now.id, next.id) : giveTeamManager(company, team.id, next.id)
  return (
    <FormDialog
      {...{ title, description, action, saving, refusal }}
      onClose={form.onClose}
      onSubmit={() => void save(after, messageFor(now, after))}
    >
      <Select label={t('notices.people.manager')} value={next.id} onChange={(event) => setPicked(event.target.value)}>
        <Choices of={choices} />
      </Select>
      {now && more && (
        <div className={styles.rest}>
          <p id={listTitle}>{t('notices.people.teamManager.also', { name: now.name })}</p>
          <ul aria-labelledby={listTitle}>
            {otherTeams.map(({ id, name }) => (
              <li key={id}>
                {t('notices.people.teamManager.alsoTeam', {
                  team: name,
                  people: countPeople(membersOf(id, company).length),
                })}
              </li>
            ))}
            {people.length > 0 && (
              <li>{t('notices.people.teamManager.alsoPeople', { people: joined(people.map(({ name }) => name)) })}</li>
            )}
          </ul>
          <Checkbox
            label={t('notices.people.teamManager.everything', { name: next.name })}
            checked={everything}
            onChange={(event) => setEverything(event.target.checked)}
          />
        </div>
      )}
      <OwnExpenses next={next} now={now} team={team} after={after} gaveAll={all} />
    </FormDialog>
  )

  /** Says too what the former manager still approves for. */
  function messageFor(former: Person | undefined, then: Company): string {
    if (!former) return t('notices.people.managerChanged')
    const left = chargesOf(former.id, then)
    const [only] = left.people
    const what = left.teams.map(({ name }) => name)
    if (only) what.push(left.people.length === 1 ? only.name : countPeople(left.people.length))
    return what.length === 0
      ? t('notices.people.managerChanged')
      : t('notices.people.teamManager.stillFor', { name: former.name, what: joined(what) })
  }
}

type OwnExpensesProps = { next: Person; now: Person | undefined; team: Team; after: Company; gaveAll: boolean }

/** Who approves for the new manager, when that person was one of the team, or approved for by the former manager. */
function OwnExpenses({ next, now, team, after, gaveAll }: OwnExpensesProps) {
  const { t } = useTranslation()
  const member = membersOf(team.id, after).find(({ id }) => id === next.id)
  const own = after.people.find(({ id }) => id === next.id)
  const approver = own && approverOf(own, after)
  const { name } = next
  if (gaveAll && now && approver?.id === now.id) {
    const names = { name, manager: now.name }
    return (
      <Alert title={t('notices.people.teamManager.staysTitle', names)}>
        {t('notices.people.teamManager.stays', names)}
      </Alert>
    )
  }
  if (!member) return null
  return (
    <Alert>
      {approver
        ? t('notices.people.teamManager.ownGoTo', { name, manager: approver.name })
        : t('notices.people.teamManager.ownOpen', { name })}
    </Alert>
  )
}

/** Only an empty team can go: the people of any other are asked for first. */
export function ArchiveDialog({ company, team, ...form }: TeamDialogProps) {
  const { t } = useTranslation()
  const { countPeople } = useWords()
  const { saving, refusal, save } = useSaving(form)
  const people = membersOf(team.id, company)
  const others = company.teams.filter(({ id }) => id !== team.id)
  const [into, setInto] = useState('')
  const [asked, setAsked] = useState(false)
  const target = others.find(({ id }) => id === into)
  const manager = managerOf(target, company)
  const shared = { saving, refusal, onClose: form.onClose }

  if (people.length === 0) {
    return (
      <FormDialog
        {...shared}
        title={t('notices.people.archive.title', { team: team.name })}
        description={t(team.newcomers ? 'notices.people.archive.textNewcomers' : 'notices.people.archive.text')}
        action={t('notices.people.archive.action')}
        onSubmit={() =>
          void save(archiveTeam(company, team.id), t('notices.people.archive.saved', { team: team.name }))
        }
      />
    )
  }
  return (
    <FormDialog
      {...shared}
      title={t('notices.people.archive.fullTitle', { team: team.name, people: countPeople(people.length) })}
      description={t(others.length === 0 ? 'notices.people.archive.fullAlone' : 'notices.people.archive.fullText')}
      action={t('notices.people.moveCount', { count: people.length })}
      disabled={others.length === 0}
      onSubmit={() => {
        setAsked(true)
        if (target === undefined) return
        const ids = people.map(({ id }) => id)
        void save(enterTeam(company, ids, target.id), t('notices.people.archive.emptied', { team: team.name }))
      }}
    >
      {others.length > 0 && (
        <div>
          <Select
            label={t('notices.people.archive.into')}
            value={into}
            error={asked && target === undefined ? t('notices.people.missing.team') : undefined}
            onChange={(event) => setInto(event.target.value)}
          >
            <option value="">{t('notices.people.chooseTeam')}</option>
            <Choices of={others} />
          </Select>
          {manager && (
            <p className={styles.consequence}>{t('notices.people.approvesForTeam', { name: manager.name })}</p>
          )}
        </div>
      )}
    </FormDialog>
  )
}
