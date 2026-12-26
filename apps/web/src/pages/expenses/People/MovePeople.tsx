import { type FormEvent, useState } from 'react'
import { Alert, Button, Select } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { Choices } from './Choices.tsx'
import { Consequences } from './Consequences.tsx'
import { enterTeam } from './company.ts'
import { PageHeading } from './PageHeading.tsx'
import styles from './People.module.css'
import { PeoplePicker } from './PeoplePicker.tsx'
import { type FormProps, useSaving } from './useSaving.ts'
import { useWords } from './useWords.ts'

/** People leave one team, or several, and enter another. It opens on the people of the team `from`. */
export function MovePeople({ company, from, ...form }: FormProps & { from: string }) {
  const { t } = useTranslation()
  const { countPeople } = useWords()
  const { saving, refusal, save } = useSaving(form)
  const [into, setInto] = useState('')
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [shownTeam, setShownTeam] = useState(from)
  const [asked, setAsked] = useState(false)
  // Whoever is in the team already cannot enter it.
  const people = company.people.filter(({ teamId }) => into === '' || teamId !== into)
  const ids = people.filter(({ id }) => ticked.has(id)).map(({ id }) => id)
  const team = company.teams.find(({ id }) => id === into)
  const after = team && enterTeam(company, ids, team.id)

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    setAsked(true)
    if (after) {
      void save(after, t('notices.people.move.saved', { people: countPeople(ids.length), team: team.name }))
    }
  }

  return (
    <>
      <PageHeading title={t('notices.people.move.title')}>{t('notices.people.move.text')}</PageHeading>
      <form className={styles.form} onSubmit={onSubmit} noValidate>
        <PeoplePicker
          company={company}
          people={people}
          chosen={new Set(ids)}
          onChange={setTicked}
          shownTeam={shownTeam}
          onShowTeam={setShownTeam}
        />
        <div className={styles.fields}>
          <Select
            label={t('notices.people.move.into')}
            value={into}
            error={asked && team === undefined ? t('notices.people.missing.team') : undefined}
            onChange={(event) => {
              setInto(event.target.value)
              if (event.target.value === shownTeam) setShownTeam('')
            }}
          >
            <option value="">{t('notices.people.chooseTeam')}</option>
            <Choices of={company.teams} />
          </Select>
        </div>
        {after && <Consequences team={team} ids={ids} after={after} />}
        {refusal && <Alert kind="danger">{refusal}</Alert>}
        <div className={styles.actions}>
          <Button type="submit" disabled={ids.length === 0} loading={saving}>
            {ids.length === 0 ? t('notices.people.move.action') : t('notices.people.moveCount', { count: ids.length })}
          </Button>
          <Button variant="secondary" onClick={form.onClose}>
            {t('notices.cancel')}
          </Button>
        </div>
      </form>
    </>
  )
}
