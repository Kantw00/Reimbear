import { can } from '@reimbear/core'
import { Link, useSearchParams } from 'react-router'
import { useCompany } from '../../../api/company.tsx'
import { useApi } from '../../../api/useApi.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { EmptyState, Skeleton, VisuallyHidden } from '../../../components/index.ts'
import { type Language, useTranslation } from '../../../i18n/index.ts'
import { NoAnswer } from '../../Unreachable.tsx'
import { Always } from './Always.tsx'
import { type Destination, destinationIn, searchOf } from './destination.ts'
import styles from './Policy.module.css'
import { type FoundPlaces, findPlaces, type PolicySheet, readPolicy } from './policyRoutes.ts'
import { Till } from './Till.tsx'

type Read = { sheet: PolicySheet; own: FoundPlaces }

async function load(language: Language): Promise<{ data?: Read; error?: unknown }> {
  const [sheet, own] = await Promise.all([readPolicy(language), findPlaces('', language)])
  if (!sheet.data || !own.data) return { error: sheet.error ?? own.error ?? {} }
  return { data: { sheet: sheet.data, own: own.data } }
}

/** What one may spend, read on a phone before anything is bought. */
export function Policy() {
  const { t, i18n } = useTranslation()
  const language = i18n.language as Language
  const { data, code, reload } = useApi(() => load(language), [language])
  const [search, setSearch] = useSearchParams()
  const title = t('shell.pages.policy')
  if (data === null && code !== null) return <NoAnswer code={code} onRetry={reload} />

  const go = (destination: Destination | null) => setSearch(destination === null ? {} : searchOf(destination))
  return (
    <div className={styles.page}>
      <title>{t('common.documentTitle', { page: title })}</title>
      <h1>{title}</h1>
      {data === null ? (
        <div role="status">
          <VisuallyHidden>{t('common.loading')}</VisuallyHidden>
          <Skeleton shape="block" height="28rem" />
        </div>
      ) : (
        <>
          {data.sheet.isSet ? (
            <Till sheet={data.sheet} own={data.own} destination={destinationIn(search)} onDestination={go} />
          ) : (
            <NoPolicy />
          )}
          {/* Without a policy, some rules can be in force all the same. */}
          <Always sheet={data.sheet} />
        </>
      )}
    </div>
  )
}

function NoPolicy() {
  const { t } = useTranslation()
  const { current } = useCompany()
  const canWrite = can(current?.roles ?? [], 'settings.manage')
  return (
    <EmptyState
      title={t('policy.page.none.title')}
      action={
        canWrite && (
          <Link to={EXPENSE_PATHS.rules} className={styles.write}>
            {t('policy.page.none.write')}
          </Link>
        )
      }
    >
      {t('policy.page.none.text', { company: current?.name ?? '' })}
    </EmptyState>
  )
}
