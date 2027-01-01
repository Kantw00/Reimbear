import { Link } from 'react-router'
import { api } from '../../../api/client.ts'
import { useApi } from '../../../api/useApi.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { Alert } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { hasFec } from '../configure/accounts.ts'
import { ExportForm } from './ExportForm.tsx'
import { ExportList } from './ExportList.tsx'
import { AccountingPage, Current, MessageLink, OlderButton, Result, Section } from './Parts.tsx'
import styles from './page.module.css'
import { useCreation } from './useCreation.ts'
import { usePages } from './usePages.ts'

/** The first step after the review: the entries for the accounting software. */
export function Exports() {
  const { t } = useTranslation()
  const ready = useApi(() => api.GET('/api/exports/ready'), [])
  const company = useApi(() => api.GET('/api/companies/current'), [])
  const past = usePages((before) =>
    api.GET('/api/exports', { params: { query: before === undefined ? {} : { before } } }),
  )
  const exports = past.pages.flatMap((page) => page.exports)
  const creation = useCreation<{ reportIds: string[] }>('export', exports)
  const made = creation.made && exports.find(({ id }) => id === creation.made?.id)
  const offersFec = company.data !== null && hasFec(company.data.country, company.data.currency)

  return (
    <AccountingPage title={t('shell.pages.exports')} intro={t('accounting.export.intro')}>
      {made && (
        <Result key={made.id}>
          <Alert kind="success" title={t('accounting.export.made.title', { number: made.number })}>
            {creation.made?.again && <p>{t('accounting.export.made.again')}</p>}
            <p>{t('accounting.export.made.text', { first: made.firstEntry, last: made.lastEntry })}</p>
            <MessageLink to={EXPENSE_PATHS.payments}>{t('accounting.export.made.pay')}</MessageLink>
          </Alert>
        </Result>
      )}
      <Section title={t('accounting.export.ready.title')}>
        {company.data?.taxMode === 'printed' && <p className={styles.muted}>{t('accounting.export.taxesInCost')}</p>}
        <Current asked={ready} isEmpty={ready.data?.months.length === 0}>
          {ready.data && (
            <ExportForm
              ready={ready.data}
              offersFec={offersFec}
              creation={creation}
              onAnswer={async () => {
                await Promise.all([ready.reload(), past.reload()])
              }}
            />
          )}
        </Current>
      </Section>
      <Section title={t('accounting.export.past.title')}>
        <Current asked={past} isEmpty={exports.length === 0}>
          {past.data && <ExportList exports={exports} currency={past.data.currency} offersFec={offersFec} />}
        </Current>
        {past.hasOlder && <OlderButton ask={past.askOlder}>{t('accounting.export.past.older')}</OlderButton>}
      </Section>
      <Section title={t('accounting.export.correct.title')}>
        <p className={styles.muted}>{t('accounting.export.correct.text')}</p>
        <Link to={`${EXPENSE_PATHS.review}?state=exported`}>{t('accounting.export.correct.action')}</Link>
      </Section>
    </AccountingPage>
  )
}
