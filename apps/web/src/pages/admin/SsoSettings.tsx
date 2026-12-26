import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { api, currentCompanyId } from '../../api/client.ts'
import { useErrorText } from '../../api/errors.ts'
import { PATHS } from '../../app/paths.ts'
import { Alert, Button, EmptyState, Tabs, useToast } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import { AdminPage, type Company, Loaded, Restricted } from './AdminPage.tsx'
import { ProviderForm } from './sso/ProviderForm.tsx'
import { KINDS, ProviderPanel } from './sso/ProviderPanel.tsx'
import { RequireRule } from './sso/RequireRule.tsx'
import type { Member, Provider } from './types.ts'
import { type Answer, type Reply, useAnswer } from './useAnswer.ts'

type Setup = { providers: Provider[]; members: Member[] }

async function loadSettings(): Promise<Reply<Setup>> {
  const [providers, members] = await Promise.all([api.GET('/api/sso/providers'), api.GET('/api/members')])
  if (!providers.data || !members.data) return { error: providers.error ?? members.error }
  return { data: { ...providers.data, ...members.data } }
}

/** The identity providers of the company, and the rule that everyone uses them. */
export function SsoSettings() {
  const { t } = useTranslation()
  return (
    <Restricted needs="settings.manage" title={t('admin.ssoSettings.title')}>
      {(company) => <Settings company={company} />}
    </Restricted>
  )
}

/**
 * The forms are parts of this page with an address of their own, `?add` and `?edit=<id>`: the back button leaves them.
 */
function Settings({ company }: { company: Company }) {
  const answer = useAnswer(loadSettings)
  const [query] = useSearchParams()
  const toast = useToast()
  const navigate = useNavigate()
  const edited = answer.data?.providers.find(({ id }) => id === query.get('edit'))

  const leaveForm = () => navigate(PATHS.ssoSettings, { state: { fromForm: true } })
  async function saved(message: string) {
    // Someone who went to another company meanwhile stays where they are.
    if (currentCompanyId() !== company.id) return void toast.show({ kind: 'success', title: company.name, message })
    await answer.reload()
    toast.show({ kind: 'success', message })
    await leaveForm()
  }

  if (query.has('add')) return <AddProvider onSaved={saved} onCancel={leaveForm} />
  if (edited) {
    return (
      <EditProvider key={edited.id} provider={edited} reload={answer.reload} onSaved={saved} onCancel={leaveForm} />
    )
  }
  return <Providers answer={answer} company={company.name} />
}

function Providers({ answer, company }: { answer: Answer<Setup>; company: string }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { state } = useLocation()
  const add = <Button onClick={() => navigate('?add')}>{t('admin.ssoSettings.add')}</Button>
  return (
    <AdminPage
      title={t('admin.ssoSettings.title')}
      intro={t('admin.ssoSettings.intro', { company })}
      action={answer.data && answer.data.providers.length > 0 && add}
      takesFocus={state?.fromForm === true}
    >
      <Loaded answer={answer}>
        {({ providers, members }) => (
          <>
            <TestResult providers={providers} />
            {providers.length === 0 && (
              <EmptyState title={t('admin.ssoSettings.empty.title')} illustration={null} action={add}>
                {t('admin.ssoSettings.empty.text')}
              </EmptyState>
            )}
            {providers.map((provider) => (
              <ProviderPanel
                key={provider.id}
                provider={provider}
                onEdit={() => navigate(`?${new URLSearchParams({ edit: provider.id })}`)}
                reload={answer.reload}
              />
            ))}
            <RequireRule
              ready={providers.some(
                ({ enabled, tested, domains }) => enabled && tested && domains.some(({ verified }) => verified),
              )}
              members={members}
            />
          </>
        )}
      </Loaded>
    </AdminPage>
  )
}

/** What came of the test that the person comes back from. Anyone can write an address, so the provider has to agree. */
function TestResult({ providers }: { providers: Provider[] }) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const [query] = useSearchParams()
  const code = query.get('test_error')
  if (code !== null) {
    return (
      <Alert kind="danger" title={t('admin.ssoSettings.testFailed')}>
        {errorText(code)}
      </Alert>
    )
  }
  const passed = providers.some(({ id, tested }) => tested && id === query.get('tested'))
  return passed && <Alert kind="success">{t('admin.ssoSettings.testPassed')}</Alert>
}

type FormPageProps = { onSaved: (message: string) => unknown; onCancel: () => unknown }

function AddProvider({ onSaved, onCancel }: FormPageProps) {
  const { t } = useTranslation()
  const form = (kind: Provider['kind']) => ({
    id: kind,
    label: KINDS[kind],
    content: (
      <ProviderForm
        key={kind}
        kind={kind}
        onDone={(name) => onSaved(t('admin.ssoSettings.form.added', { name }))}
        onCancel={onCancel}
      />
    ),
  })
  return (
    <AdminPage title={t('admin.ssoSettings.add')} takesFocus>
      <Tabs label={t('admin.ssoSettings.form.kind')} tabs={[form('saml'), form('oidc')]} />
    </AdminPage>
  )
}

function EditProvider({
  provider,
  reload,
  onSaved,
  onCancel,
}: FormPageProps & { provider: Provider; reload: () => Promise<void> }) {
  const { t } = useTranslation()
  return (
    <AdminPage title={t('admin.ssoSettings.editName', { name: provider.name })} takesFocus>
      <ProviderForm
        kind={provider.kind}
        provider={provider}
        onDone={(name) => onSaved(t('admin.ssoSettings.form.saved', { name }))}
        onCancel={onCancel}
        reload={reload}
      />
    </AdminPage>
  )
}
