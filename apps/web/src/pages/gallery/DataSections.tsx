import { useState } from 'react'
import { Badge, Pagination, Table, type TableColumn, Tabs } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import styles from './DataSections.module.css'
import { Example, Section } from './Section.tsx'
import { SAMPLE_REPORTS, SAMPLE_TOTAL, type SampleReport } from './sampleReports.ts'

const TONES = { reviewing: 'accent', ready: 'success', missingReceipt: 'danger' } as const

// Each sample has a name of its own: a screen reader lists the navigations of a page by their names.
function SamplePagination({ label, pageCount, start }: { label: string; pageCount: number; start: number }) {
  const [page, setPage] = useState(start)
  return <Pagination label={label} page={page} pageCount={pageCount} onPageChange={setPage} />
}

export function DataSections() {
  const { t } = useTranslation()
  const statuses = {
    reviewing: t('gallery.sample.statusReviewing'),
    ready: t('gallery.sample.statusReady'),
    missingReceipt: t('gallery.sample.statusMissingReceipt'),
  }
  const columns: TableColumn<SampleReport>[] = [
    {
      id: 'report',
      header: t('gallery.sample.report'),
      cell: (report) => report.title,
      footer: t('gallery.sample.total'),
    },
    { id: 'employee', header: t('gallery.sample.employee'), cell: (report) => report.employee },
    {
      id: 'status',
      header: t('gallery.sample.status'),
      cell: (report) => <Badge tone={TONES[report.status]}>{statuses[report.status]}</Badge>,
    },
    { id: 'amount', header: 'CHF', cell: (report) => report.amount, align: 'end', footer: SAMPLE_TOTAL },
  ]
  const table = (selectedKey?: string) => (
    <Table
      caption={t('gallery.sample.reportsToReview')}
      columns={columns}
      rows={SAMPLE_REPORTS}
      rowKey={(report) => report.id}
      selectedKey={selectedKey}
    />
  )
  return (
    <>
      <Section name="Table">
        <Example label={t('gallery.state.selectedRow')} wide stretch>
          {table('zurich')}
        </Example>
        <Example label={t('gallery.state.narrow')} stretch>
          <div className={styles.narrow}>{table()}</div>
        </Example>
      </Section>

      <Section name="Tabs">
        <Example label={t('gallery.state.default')} wide stretch>
          <Tabs
            label={t('gallery.sample.companySettings')}
            tabs={[
              {
                id: 'general',
                label: t('gallery.sample.tabGeneral'),
                content: <p>{t('gallery.sample.tabGeneralText')}</p>,
              },
              {
                id: 'security',
                label: t('gallery.sample.tabSecurity'),
                content: <p>{t('gallery.sample.tabSecurityText')}</p>,
              },
              { id: 'sso', label: t('gallery.sample.ssoTitle'), content: <p>{t('gallery.sample.ssoText')}</p> },
              {
                id: 'log',
                label: t('gallery.sample.activityLog'),
                content: <p>{t('gallery.sample.activityLogText')}</p>,
              },
            ]}
          />
        </Example>
      </Section>

      <Section name="Pagination">
        <Example label={t('gallery.state.fewPages')} wide stretch>
          <SamplePagination label={t('gallery.state.fewPages')} pageCount={5} start={2} />
        </Example>
        <Example label={t('gallery.state.manyPages')} wide stretch>
          <SamplePagination label={t('gallery.state.manyPages')} pageCount={24} start={6} />
        </Example>
        <Example label={t('gallery.state.narrow')} stretch>
          <div className={styles.narrow}>
            <SamplePagination label={t('gallery.state.narrow')} pageCount={24} start={6} />
          </div>
        </Example>
      </Section>
    </>
  )
}
