import { type FormEvent, useId, useState } from 'react'
import { api } from '../../../api/client.ts'
import { useCompany } from '../../../api/company.tsx'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { useSession } from '../../../api/session.tsx'
import { Alert, Button, Select, useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { Choices } from './Choices.tsx'
import type { Company, Person } from './company.ts'
import styles from './People.module.css'

type StuckProps = {
  company: Company
  /** The only person who approves, or nothing when nobody does. */
  person: Person | undefined
  onSaved: () => Promise<void>
}

/** The one case in which nothing moves at all: someone else has to be given the right to approve. */
export function Stuck({ company, person, onSaved }: StuckProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const toast = useToast()
  const { user } = useSession()
  const { current, review } = useCompany()
  const title = useId()
  const [chosen, setChosen] = useState('')
  const [asked, setAsked] = useState(false)
  const [saving, setSaving] = useState(false)
  const [code, setCode] = useState<string | null>(null)
  const others = company.people.filter(({ id }) => id !== person?.id)

  async function makeManager({ id }: Person): Promise<string | null> {
    // The roles belong to the membership, which has an id of its own.
    const { data, error } = await api.GET('/api/members')
    if (error) return codeOf(error)
    const member = data.members.find(({ userId }) => userId === id)
    if (!member) return 'NOT_FOUND'
    if (!member.roles.includes('manager')) {
      const role = await api.PATCH('/api/members/{id}', {
        params: { path: { id: member.id } },
        body: { roles: [...member.roles, 'manager'] },
      })
      if (role.error) return codeOf(role.error)
    }
    if (!person) return null
    const path = { userId: person.id }
    const given = await api.PATCH('/api/people/{userId}', { params: { path }, body: { managerId: id } })
    return given.error ? codeOf(given.error) : null
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setAsked(true)
    const next = others.find(({ id }) => id === chosen)
    if (!next) return
    setSaving(true)
    const refusal = await makeManager(next)
    setSaving(false)
    setCode(refusal)
    if (refusal === null) toast.show({ kind: 'success', message: t('notices.people.stuck.saved') })
    await onSaved()
    // An administrator who approves from now on has another menu.
    if (next.id === user?.id) await review()
  }

  const names = { name: person?.name ?? '', company: current?.name ?? '' }
  return (
    <section className={`${styles.first} ${styles.stuck}`} aria-labelledby={title}>
      <div className={styles.words}>
        <h2 id={title}>{t(person ? 'notices.people.stuck.title' : 'notices.people.stuck.noneTitle', names)}</h2>
        <p>{t(person ? 'notices.people.stuck.text' : 'notices.people.stuck.noneText', names)}</p>
      </div>
      {code && <Alert kind="danger">{errorText(code)}</Alert>}
      <form className={styles.choose} onSubmit={(event) => void onSubmit(event)} noValidate>
        <Select
          label={t(person ? 'notices.people.stuck.label' : 'notices.people.stuck.noneLabel', names)}
          value={chosen}
          onChange={(event) => setChosen(event.target.value)}
          error={asked && chosen === '' ? t('notices.people.missing.person') : undefined}
        >
          <option value="">{t('notices.people.choosePerson')}</option>
          <Choices of={others} />
        </Select>
        <Button type="submit" loading={saving}>
          {t('notices.people.stuck.action')}
        </Button>
      </form>
    </section>
  )
}
