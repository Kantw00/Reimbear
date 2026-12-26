import { useState } from 'react'
import { Checkbox, Select, TextField } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { Choices } from './Choices.tsx'
import { type Company, type Person, teamOf } from './company.ts'
import styles from './PeoplePicker.module.css'
import { TextButton } from './TextButton.tsx'
import { useWords } from './useWords.ts'

const NO_TEAM = 'none'

type PeoplePickerProps = {
  company: Company
  /** Those who can be chosen. */
  people: Person[]
  chosen: ReadonlySet<string>
  onChange: (chosen: ReadonlySet<string>) => void
  /** The team whose people are shown, or nothing for everyone. */
  shownTeam: string
  onShowTeam: (teamId: string) => void
}

/** Boxes to tick, for ten people as well as for fifty: each with the team they are in, those without one first. */
export function PeoplePicker({ company, people, chosen, onChange, shownTeam, onShowTeam }: PeoplePickerProps) {
  const { t } = useTranslation()
  const { listed } = useWords()
  const [search, setSearch] = useState('')
  const wanted = search.trim().toLowerCase()
  const shown = people
    .filter(({ name }) => name.toLowerCase().includes(wanted))
    .filter(({ teamId }) => shownTeam === '' || (teamId ?? NO_TEAM) === shownTeam)
    // The server gave them by name, and the sort keeps that order.
    .sort((a, b) => Number(a.teamId !== null) - Number(b.teamId !== null))
  const ticked = people.filter(({ id }) => chosen.has(id))
  const areAllTicked = shown.every(({ id }) => chosen.has(id))

  function tick(some: readonly Person[], on: boolean) {
    const next = new Set(chosen)
    for (const { id } of some) {
      if (on) next.add(id)
      else next.delete(id)
    }
    onChange(next)
  }

  return (
    <fieldset className={styles.picker}>
      <legend>{t('notices.people.picker.title')}</legend>
      <div className={styles.tools}>
        <TextField
          label={t('notices.people.find')}
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {company.teams.length > 0 && (
          <Select
            label={t('notices.people.picker.show')}
            value={shownTeam}
            onChange={(event) => onShowTeam(event.target.value)}
          >
            <option value="">{t('notices.people.picker.everyone')}</option>
            {company.people.some(({ teamId }) => teamId === null) && (
              <option value={NO_TEAM}>{t('notices.people.inNoTeam')}</option>
            )}
            <Choices of={company.teams} />
          </Select>
        )}
      </div>
      <div className={styles.count}>
        <p aria-live="polite">
          {ticked.length === 0
            ? t('notices.people.picker.nobodyChosen')
            : t('notices.people.picker.chosen', { count: ticked.length, people: listed(ticked) })}
        </p>
        {shown.length > 1 && shown.length < people.length && (
          <TextButton onClick={() => tick(shown, !areAllTicked)}>
            {t(areAllTicked ? 'notices.people.picker.untickAll' : 'notices.people.picker.tickAll', {
              count: shown.length,
            })}
          </TextButton>
        )}
      </div>
      {shown.length === 0 ? (
        <p className={styles.nobody}>
          {t(wanted === '' ? 'notices.people.picker.nobodyLeft' : 'notices.people.picker.nobodyFound')}
        </p>
      ) : (
        <ul className={styles.people}>
          {shown.map((person) => (
            <li key={person.id}>
              <Checkbox
                className={styles.person}
                label={
                  <span className={styles.label}>
                    <span>{person.name}</span>{' '}
                    <span className={styles.team}>{teamOf(person, company)?.name ?? t('notices.people.noTeam')}</span>
                  </span>
                }
                checked={chosen.has(person.id)}
                onChange={(event) => tick([person], event.target.checked)}
              />
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  )
}
