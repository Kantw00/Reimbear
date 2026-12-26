import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { api } from '../../../api/client.ts'
import { useCompany } from '../../../api/company.tsx'
import { useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { PATHS } from '../../../app/paths.ts'
import { Alert, Button, EmptyState, Skeleton, Spinner, useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { AccountsToConfirm } from './AccountsToConfirm.tsx'
import { changesBetween, sendChanges } from './changes.ts'
import { approversOf, type Company, companyOf, onlyApproverOf } from './company.ts'
import { Decisions } from './Decisions.tsx'
import { ManagerList } from './ManagerList.tsx'
import { MovePeople } from './MovePeople.tsx'
import { NewTeam } from './NewTeam.tsx'
import { PageHeading } from './PageHeading.tsx'
import styles from './People.module.css'
import { SecondApproval } from './SecondApproval.tsx'
import { Stuck } from './Stuck.tsx'
import { TeamList } from './TeamList.tsx'
import type { Save } from './useSaving.ts'

/** The teams, their people and who approves for each. */
export function People() {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const { data, code, loading, reload } = useApi(async () => {
    const [people, teams] = await Promise.all([api.GET('/api/people'), api.GET('/api/teams')])
    if (!people.data) return { error: people.error }
    if (!teams.data) return { error: teams.error }
    return { data: companyOf(people.data, teams.data) }
  }, [])

  return (
    <div className={styles.page}>
      {code !== null && (
        <Alert kind="danger">
          <p>{errorText(code)}</p>
          <Button variant="secondary" loading={loading} onClick={() => void reload()}>
            {t('notices.retry')}
          </Button>
        </Alert>
      )}
      {!data && <PageHeading title={t('notices.people.title')} />}
      {!data && code === null && (
        <>
          <Spinner />
          <Skeleton lines={8} height={24} />
        </>
      )}
      {data && (data.people.length === 1 ? <Alone /> : <WhoApprovesWhom company={data} onReload={reload} />)}
    </div>
  )
}

function Alone() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { current } = useCompany()
  return (
    <>
      <PageHeading title={t('notices.people.titleManagers')} />
      <EmptyState
        title={t('notices.people.alone.title', { company: current?.name ?? '' })}
        action={<Button onClick={() => void navigate(PATHS.members)}>{t('notices.people.alone.action')}</Button>}
      >
        {t('notices.people.alone.text')}
      </EmptyState>
    </>
  )
}

/** The list, or the page that takes its place: a new team, or people who leave the team `from`. */
type View = 'list' | 'new' | { from: string }

function WhoApprovesWhom({ company, onReload }: { company: Company; onReload: () => Promise<void> }) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const toast = useToast()
  const [view, setView] = useState<View>('list')
  const page = useRef<HTMLDivElement>(null)
  const shown = useRef(view)

  // Another view takes the place of the page, so the focus goes to its title.
  useEffect(() => {
    if (shown.current === view) return
    shown.current = view
    const title = page.current?.querySelector('h1')
    title?.setAttribute('tabindex', '-1')
    title?.focus()
  }, [view])

  const save: Save = async (after, message) => {
    const refusal = await sendChanges(changesBetween(company, after))
    // After a refusal too: some of it can be made, and what is on the page was out of date.
    await onReload()
    if (refusal === null) toast.show({ kind: 'success', message })
    return refusal
  }

  async function saveNow(after: Company, message: string) {
    const refusal = await save(after, message)
    if (refusal !== null) toast.show({ kind: 'danger', message: errorText(refusal) })
  }

  const form = { company, onSave: save, onClose: () => setView('list') }
  const hasTeams = company.teams.length > 0
  const onlyApprover = onlyApproverOf(company)
  return (
    <div ref={page} className={styles.page}>
      {view === 'new' && <NewTeam {...form} />}
      {typeof view === 'object' && <MovePeople {...form} from={view.from} />}
      {view === 'list' && (
        <>
          {hasTeams ? (
            <PageHeading
              title={t('notices.people.title')}
              action={<Button onClick={() => setView('new')}>{t('notices.people.new')}</Button>}
            >
              {t('notices.people.intro')}
            </PageHeading>
          ) : (
            <PageHeading title={t('notices.people.titleManagers')}>{t('notices.people.introManagers')}</PageHeading>
          )}
          {(onlyApprover || approversOf(company).length === 0) && (
            <Stuck company={company} person={onlyApprover} onSaved={onReload} />
          )}
          <Decisions company={company} onSave={save} />
          {hasTeams ? (
            <TeamList
              company={company}
              onSave={save}
              onSaveNow={(after, message) => void saveNow(after, message)}
              onMove={(from) => setView({ from })}
            />
          ) : (
            <ManagerList company={company} onSave={save} onNewTeam={() => setView('new')} />
          )}
          <SecondApproval company={company} />
          <AccountsToConfirm company={company} />
        </>
      )}
    </div>
  )
}
