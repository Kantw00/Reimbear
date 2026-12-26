import { api } from '../../../api/client.ts'
import { useApi } from '../../../api/useApi.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { ConfigurePage } from '../configure/ConfigurePage.tsx'
import { usePermission } from '../configure/usePermission.ts'
import { CountryRules } from './CountryRules.tsx'
import { Retention } from './Retention.tsx'
import { SpendingRules } from './SpendingRules.tsx'

/** What every expense is checked against: the rules of the company, and those of its country. */
export function Rules() {
  const { t } = useTranslation()
  const isAdmin = usePermission('settings.manage')
  const rules = useApi(() => api.GET('/api/rules'), [])
  const settings = useApi(() => api.GET('/api/accounting-settings'), [])
  return (
    <ConfigurePage title={t('shell.pages.rules')} intro={t('configure.rules.intro')} asked={[rules, settings]}>
      {rules.data && settings.data && (
        <>
          <SpendingRules
            rules={rules.data.rules}
            currency={settings.data.currency}
            isAdmin={isAdmin}
            onChanged={rules.reload}
          />
          <Retention
            years={settings.data.retentionYears}
            minimum={settings.data.countryRules.retentionYears}
            isAdmin={isAdmin}
            onChanged={settings.reload}
          />
          <CountryRules settings={settings.data} />
        </>
      )}
    </ConfigurePage>
  )
}
