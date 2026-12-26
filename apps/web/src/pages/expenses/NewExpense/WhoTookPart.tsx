import { type KeyboardEvent, useState } from 'react'
import { Avatar, Button, TextField } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { CloseIcon } from '../../../icons/index.ts'
import { PERSON_LENGTH, textOf } from './form.ts'
import page from './NewExpense.module.css'
import type { Change } from './useDraft.ts'
import styles from './WhoTookPart.module.css'

/** As many as the server takes. */
const MOST_PEOPLE = 50

type WhoTookPartProps = { people: readonly string[]; isMeal: boolean; change: Change; error: string | undefined }

/** Those who took part, for a category that asks for them. */
export function WhoTookPart({ people, isMeal, change, error }: WhoTookPartProps) {
  const { t } = useTranslation()
  const [name, setName] = useState('')

  function add() {
    const added = textOf(name)
    if (added === null) return
    change(({ attendees }) => ({ attendees: attendees.includes(added) ? attendees : [...attendees, added] }))
    setName('')
  }

  /** Enter adds the person. It would otherwise send the expense without them. */
  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Enter') return
    event.preventDefault()
    add()
  }

  return (
    <fieldset className={`${page.wide} ${styles.people}`} data-field="attendees">
      <legend>{t(isMeal ? 'expenses.form.people.atTable' : 'expenses.form.people.tookPart')}</legend>
      {people.length > 0 && (
        <ul>
          {people.map((person) => (
            <li key={person}>
              <Avatar name={person.split(',')[0] ?? person} size="small" decorative />
              {person}
              <button
                type="button"
                className={styles.remove}
                aria-label={t('expenses.form.people.remove', { name: person })}
                onClick={() => change(({ attendees }) => ({ attendees: attendees.filter((one) => one !== person) }))}
              >
                <CloseIcon size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {people.length < MOST_PEOPLE && (
        <div className={styles.add}>
          <TextField
            label={t('expenses.form.people.add')}
            hideLabel
            placeholder={t('expenses.form.people.placeholder')}
            autoComplete="off"
            maxLength={PERSON_LENGTH}
            value={name}
            onChange={({ target }) => setName(target.value)}
            onKeyDown={onKeyDown}
            // Typed and not added is still meant.
            onBlur={add}
            error={error}
          />
          <Button variant="secondary" disabled={name.trim() === ''} onClick={add}>
            {t('expenses.form.people.addAction')}
          </Button>
        </div>
      )}
    </fieldset>
  )
}
