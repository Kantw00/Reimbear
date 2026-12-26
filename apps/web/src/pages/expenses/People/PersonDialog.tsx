import { useState } from 'react'
import { Select } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { Choices } from './Choices.tsx'
import { approversOf, enterTeam, giveManager, managerOf, type Person } from './company.ts'
import { FormDialog, NoOtherManager } from './FormDialog.tsx'
import { type FormProps, useSaving } from './useSaving.ts'

/** One person: the team they are in, and the manager chosen for them alone, if any. */
export function PersonDialog({ company, person, ...form }: FormProps & { person: Person }) {
  const { t } = useTranslation()
  const { saving, code, refusal, save, forget } = useSaving(form)
  const [teamId, setTeamId] = useState(person.teamId ?? '')
  const [managerId, setManagerId] = useState(person.ownManagerId ?? '')
  const [asked, setAsked] = useState(false)
  /** Whose name was sent last, for a refusal: that person is then no longer among the choices. */
  const [sent, setSent] = useState<string>()

  const approvers = approversOf(company).filter(({ id }) => id !== person.id)
  const team = company.teams.find(({ id }) => id === teamId)
  const ofTeam = managerOf(team, company)
  const followsTeam = team !== undefined && team.managerId !== person.id
  const choices = approvers.filter(({ id }) => id !== ofTeam?.id)
  const own = choices.find(({ id }) => id === managerId)
  const isGone = code === 'MANAGER_NOT_ALLOWED'

  function error() {
    if (isGone) return sent === undefined ? refusal : t('notices.people.gone', { name: sent })
    return asked && !own && !followsTeam ? t('notices.people.missing.manager') : undefined
  }

  return (
    <FormDialog
      title={t('notices.people.person.title', { name: person.name })}
      description={t('notices.people.person.text')}
      action={t('notices.save')}
      saving={saving}
      refusal={isGone ? undefined : refusal}
      onClose={form.onClose}
      onSubmit={() => {
        setAsked(true)
        if (!own && !followsTeam) return
        setSent(own?.name)
        const moved = enterTeam(company, [person.id], teamId === '' ? null : teamId)
        void save(
          giveManager(moved, [person.id], own?.id ?? null),
          t('notices.people.person.saved', { name: person.name }),
        )
      }}
    >
      <Select label={t('notices.people.team')} value={teamId} onChange={(event) => setTeamId(event.target.value)}>
        {person.teamId === null && <option value="">{t('notices.people.noTeam')}</option>}
        <Choices of={company.teams} />
      </Select>
      <Select
        label={t('notices.people.manager')}
        value={own?.id ?? ''}
        error={error()}
        onChange={(event) => {
          setManagerId(event.target.value)
          forget()
        }}
      >
        <option value="">
          {!followsTeam
            ? t('notices.people.chooseManager')
            : ofTeam
              ? t('notices.people.person.ofTeam', { name: ofTeam.name })
              : t('notices.people.person.ofTeamNobody')}
        </option>
        <Choices of={choices} />
      </Select>
      {approvers.length === 0 && <NoOtherManager />}
    </FormDialog>
  )
}
