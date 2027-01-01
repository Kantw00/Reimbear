import type { AnyCountry } from '@reimbear/core'
import { api } from '../../../api/client.ts'
import { zoneOf } from '../../../api/companyTime.ts'
import { useApi } from '../../../api/useApi.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { type Language, useLocale, useTranslation } from '../../../i18n/index.ts'
import { ShowIcon } from '../../../icons/index.ts'
import { ConfigurePage } from '../configure/ConfigurePage.tsx'
import { usePermission } from '../configure/usePermission.ts'
import { readPolicy } from '../Policy/policyRoutes.ts'
import { History } from '../PolicySettings/History.tsx'
import { PageLink } from '../PolicySettings/Parts.tsx'
import { PolicySheet } from '../PolicySettings/PolicySheet.tsx'
import { CountryRules } from './CountryRules.tsx'
import { Retention } from './Retention.tsx'

/** The expense policy as it is written, with how long receipts are kept and what the country says. */
export function Rules() {
  const { t, i18n } = useTranslation()
  const locale = useLocale()
  const isAdmin = usePermission('settings.manage')
  const policy = useApi(() => readPolicy(i18n.language as Language), [i18n.language])
  const settings = useApi(() => api.GET('/api/accounting-settings'), [])
  const categories = useApi(() => api.GET('/api/categories'), [])
  return (
    <ConfigurePage
      title={t('shell.pages.rules')}
      intro={t('policySettings.intro')}
      action={
        policy.data?.isSet && (
          <PageLink to={EXPENSE_PATHS.policy} icon={<ShowIcon />}>
            {t('policySettings.see')}
          </PageLink>
        )
      }
      asked={[policy, settings, categories]}
    >
      {policy.data && settings.data && categories.data && (
        <>
          <PolicySheet
            policy={policy.data}
            categories={categories.data.categories}
            settings={settings.data}
            isAdmin={isAdmin}
            onChanged={policy.reload}
          />
          <History
            policy={policy.data}
            categories={categories.data.categories}
            context={{
              ...{ currency: settings.data.currency, country: settings.data.country as AnyCountry, locale },
              distanceUnit: settings.data.distanceUnit,
            }}
            timeZone={zoneOf(settings.data)}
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
