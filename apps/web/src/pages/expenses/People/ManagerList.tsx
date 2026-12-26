import { useId, useState } from 'react'
import { useCompanyToday } from '../../../api/useCompanyCountry.ts'
import { Alert, Avatar, Select } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { ApproverNote } from './ApproverNote.tsx'
import { Choices } from './Choices.tsx'
import { approversOf, type Company, giveManager, type Person } from './company.ts'
import { FormDialog, NoOtherManager } from './FormDialog.tsx'
import { Names } from './Names.tsx'
import styles from './People.module.css'
import { TextButton } from './TextButton.tsx'
import { type FormProps, type Save, useSaving } from './useSaving.ts'
import { useWords } from './useWords.ts'

/** Whose manager is being changed: one person, or everyone a manager approves for. */
type Moving = { from: Person; ids: string[]; isOne: boolean }

type ManagerListProps = { company: Company; onSave: Save; onNewTeam: () => void }

/** A company without a team: each manager, with the people who were given to them one by one. */
export function ManagerList({ company, onSave, onNewTeam }: ManagerListProps) {
  const { t } = useTranslation()
  const today = useCompanyToday()
  const title = useId()
  const [moving, setMoving] = useState<Moving | null>(null)
  const approvers = approversOf(company)
  return (
    <>
      <section className={styles.section} aria-labelledby={title}>
        <div className={styles.words}>
          <h2 id={title}>{t('notices.people.managers.title', { count: approvers.length })}</h2>
          <p className={styles.muted}>{t('notices.people.managers.text')}</p>
        </div>
        {approvers.map((approver) => (
          <Managed key={approver.id} approver={approver} company={company} today={today} onMove={setMoving} />
        ))}
        <p className={styles.offer}>
          {t('notices.people.managers.offer')}{' '}
          <TextButton onClick={onNewTeam}>{t('notices.people.managers.make')}</TextButton>
        </p>
      </section>
      {moving && <MoveDialog {...moving} company={company} onSave={onSave} onClose={() => setMoving(null)} />}
    </>
  )
}

type ManagedProps = { approver: Person; company: Company; today: string; onMove: (moving: Moving) => void }

/** One manager, and beside them everyone they approve for. */
function Managed({ approver, company, today, onMove }: ManagedProps) {
  const { t } = useTranslation()
  const people = company.people.filter(({ ownManagerId }) => ownManagerId === approver.id)
  const count = people.length
  return (
    <section className={styles.team} aria-labelledby={`manager-${approver.id}`}>
      <div className={styles.approver}>
        <Avatar name={approver.name} decorative />
        <div className={styles.who}>
          <h3 id={`manager-${approver.id}`}>{approver.name}</h3>
          <span className={styles.small}>
            {count === 0 ? t('notices.people.managers.nobody') : t('notices.people.managers.approvesFor', { count })}
          </span>
          <ApproverNote approver={approver} company={company} today={today} />
          {count > 1 && (
            <TextButton onClick={() => onMove({ from: approver, ids: people.map(({ id }) => id), isOne: false })}>
              {t('notices.people.managers.moveAll', { count })}
            </TextButton>
          )}
        </div>
      </div>
      {count > 0 && (
        <Names
          people={people}
          company={company}
          onOpen={({ id }) => onMove({ from: approver, ids: [id], isOne: true })}
        />
      )}
    </section>
  )
}

/** Another manager for one person, or for all of a manager. All can go to one of them, who then stays behind. */
function MoveDialog({ company, from, ids, isOne, ...form }: FormProps & Moving) {
  const { t } = useTranslation()
  const { listed } = useWords()
  const { saving, refusal, save } = useSaving(form)
  const people = company.people.filter(({ id }) => ids.includes(id))
  const [only] = people
  // Nobody is offered as their own manager.
  const choices = approversOf(company).filter(({ id }) => id !== (isOne ? only?.id : from.id))
  const outside = choices.find(({ id }) => !ids.includes(id))
  const [picked, setPicked] = useState(isOne ? from.id : (outside ?? choices[0])?.id)
  const chosen = choices.find(({ id }) => id === picked) ?? outside ?? choices[0]
  const staying = people.find(({ id }) => id === chosen?.id)
  const moved = people.filter((one) => one !== staying)
  const names = { name: staying?.name ?? '', manager: from.name }
  return (
    <FormDialog
      title={
        isOne
          ? t('notices.people.person.title', { name: only?.name ?? '' })
          : t('notices.people.managers.moveTitle', { name: from.name })
      }
      description={
        isOne ? t('notices.people.person.text') : t('notices.people.managers.moveText', { people: listed(moved) })
      }
      action={isOne ? t('notices.people.teamManager.action') : t('notices.people.moveCount', { count: moved.length })}
      disabled={!chosen || moved.length === 0}
      saving={saving}
      refusal={refusal}
      onClose={form.onClose}
      onSubmit={() => {
        if (!chosen) return
        const after = giveManager(
          company,
          moved.map(({ id }) => id),
          chosen.id,
        )
        void save(after, t('notices.people.managerChanged'))
      }}
    >
      {!chosen ? (
        <NoOtherManager />
      ) : (
        <>
          <Select
            label={t('notices.people.manager')}
            value={chosen.id}
            onChange={(event) => setPicked(event.target.value)}
          >
            <Choices of={choices} />
          </Select>
          {staying && (
            <Alert title={t('notices.people.teamManager.staysTitle', names)}>
              {t('notices.people.teamManager.stays', names)}
            </Alert>
          )}
        </>
      )}
    </FormDialog>
  )
}
