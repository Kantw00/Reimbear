import { type FormEvent, useState } from 'react'
import { Alert, Button, Checkbox, Select, TextField } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { Choices } from './Choices.tsx'
import { Consequences } from './Consequences.tsx'
import { addTeam, approversOf, isNameTaken, receiveNewcomers, type Team } from './company.ts'
import { PageHeading } from './PageHeading.tsx'
import styles from './People.module.css'
import { PeoplePicker } from './PeoplePicker.tsx'
import { useNameProblem } from './useNameProblem.ts'
import { type FormProps, useSaving } from './useSaving.ts'

/** A name, a manager and the people, on one page. */
export function NewTeam({ company, ...form }: FormProps) {
  const { t } = useTranslation()
  const { saving, code, refusal, save, forget } = useSaving(form)
  // Kept from one attempt to the next, so that a lost answer does not make a second team.
  const [id] = useState(() => crypto.randomUUID())
  const [name, setName] = useState('')
  const [managerId, setManagerId] = useState('')
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [shownTeam, setShownTeam] = useState('')
  const receiver = company.teams.find((team) => team.newcomers && team.id !== id)
  // Without this, the first team of a company would spare nobody the set-up of a new person.
  const [newcomers, setNewcomers] = useState(receiver === undefined)
  const [asked, setAsked] = useState(false)

  const approvers = approversOf(company)
  const manager = approvers.find((one) => one.id === managerId)
  const wrongName = useNameProblem(name, isNameTaken(name, company, id) || code === 'NAME_TAKEN')
  const team: Team = {
    id,
    name: name.trim(),
    managerId: manager?.id ?? null,
    managerName: manager?.name ?? null,
    newcomers: false,
  }
  const added = addTeam(company, team, [...chosen])
  const after = newcomers ? receiveNewcomers(added, id) : added

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    setAsked(true)
    if (wrongName === undefined && manager) void save(after, t('notices.people.form.saved', { team: team.name }))
  }

  return (
    <>
      <PageHeading title={t('notices.people.form.title')}>{t('notices.people.form.text')}</PageHeading>
      <form className={styles.form} onSubmit={onSubmit} noValidate>
        <div className={styles.fields}>
          <TextField
            label={t('notices.people.name')}
            autoComplete="off"
            maxLength={100}
            value={name}
            error={asked ? wrongName : undefined}
            onChange={(event) => {
              setName(event.target.value)
              forget()
            }}
          />
          <Select
            label={t('notices.people.manager')}
            value={manager?.id ?? ''}
            error={asked && !manager ? t('notices.people.missing.teamManager') : undefined}
            onChange={(event) => setManagerId(event.target.value)}
          >
            <option value="">{t('notices.people.chooseManager')}</option>
            <Choices of={approvers} />
          </Select>
        </div>
        <Checkbox
          label={t('notices.people.form.newcomers')}
          hint={
            receiver
              ? t('notices.people.form.newcomersNow', { team: receiver.name })
              : t('notices.people.form.newcomersFirst')
          }
          checked={newcomers}
          onChange={(event) => setNewcomers(event.target.checked)}
        />
        <PeoplePicker
          company={company}
          people={company.people}
          chosen={chosen}
          onChange={setChosen}
          shownTeam={shownTeam}
          onShowTeam={setShownTeam}
        />
        <Consequences team={team} ids={[...chosen]} after={after} />
        {refusal && code !== 'NAME_TAKEN' && <Alert kind="danger">{refusal}</Alert>}
        <div className={styles.actions}>
          <Button type="submit" loading={saving}>
            {t('notices.people.form.action')}
          </Button>
          <Button variant="secondary" onClick={form.onClose}>
            {t('notices.cancel')}
          </Button>
        </div>
      </form>
    </>
  )
}
