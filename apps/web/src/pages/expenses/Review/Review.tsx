import { useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { api } from '../../../api/client.ts'
import { useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { Alert, Button, Select, Tabs } from '../../../components/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { ForeignTaxes } from './ForeignTaxes.tsx'
import { periodsUntil, writePeriod } from './periods.ts'
import styles from './Review.module.css'
import { ReviewTable } from './ReviewTable.tsx'
import { SHOWN_STATES, type ShownState } from './reviewData.ts'
import { VehicleYears } from './VehicleYears.tsx'

const isShown = (state: string | null): state is ShownState => SHOWN_STATES.some((each) => each === state)

/** What the address says, and a way to say something else. The page before this one stays one step back. */
function useQuery(): [URLSearchParams, (query: Record<string, string>) => void] {
  const { search } = useLocation()
  const navigate = useNavigate()
  const set = (query: Record<string, string>) =>
    void navigate({ search: new URLSearchParams(query).toString() }, { replace: true })
  return [new URLSearchParams(search), set]
}

/** The approved expenses, for accounting to check, and the taxes of other countries. The address says what is shown. */
export function Review() {
  const { t } = useTranslation()
  const [query, setQuery] = useQuery()
  const title = t('shell.pages.review')
  return (
    <div className={styles.page}>
      <title>{t('common.documentTitle', { page: title })}</title>
      <h1>{title}</h1>
      <Tabs
        label={title}
        selected={query.get('tab') === 'foreign' ? 'foreign' : 'lines'}
        onSelect={(tab) => setQuery(tab === 'foreign' ? { tab } : {})}
        tabs={[
          { id: 'lines', label: t('accounting.review.tabs.lines'), content: <Expenses /> },
          { id: 'foreign', label: t('accounting.review.tabs.foreign'), content: <ForeignTaxes today={new Date()} /> },
        ]}
      />
    </div>
  )
}

/** The table, with the choice of what it shows: what is to review, or what was reviewed before and can be reversed. */
function Expenses() {
  const { t } = useTranslation()
  const locale = useLocale()
  const [query, setQuery] = useQuery()
  const [periods] = useState(() => periodsUntil(new Date()))
  const asked = query.get('state')
  const state = isShown(asked) ? asked : 'approved'
  // What is to review is shown whole: nothing should be forgotten because of its day.
  const period = state === 'approved' ? undefined : periods.find(({ id }) => id === query.get('period'))

  const categories = useApi(() => api.GET('/api/categories'), [])
  const projects = useApi(() => api.GET('/api/projects'), [])
  const settings = useApi(() => api.GET('/api/accounting-settings'), [])

  const lists = { categories, projects, settings }
  const missing = (['categories', 'projects', 'settings'] as const).filter((name) => lists[name].code !== null)
  const box = useRef<HTMLDivElement>(null)

  const show = (next: { state: string; period?: string | undefined }) =>
    setQuery({
      ...(next.state !== 'approved' && { state: next.state }),
      ...(next.period && next.state !== 'approved' && { period: next.period }),
    })
  return (
    <div ref={box} tabIndex={-1} className={styles.expenses}>
      {missing.length > 0 && (
        <MissingLists
          lists={missing.map((name) => ({ name, code: lists[name].code ?? 'UNKNOWN' }))}
          loading={missing.some((name) => lists[name].loading)}
          onRetry={() => {
            // The button goes away once all is there.
            box.current?.focus()
            for (const name of missing) void lists[name].reload()
          }}
        />
      )}
      <div className={styles.choices}>
        <Select
          label={t('accounting.review.shown')}
          className={styles.choice}
          value={state}
          onChange={(event) => show({ state: event.target.value, period: period?.id })}
        >
          {SHOWN_STATES.map((each) => (
            <option key={each} value={each}>
              {t(`accounting.review.states.${each}`)}
            </option>
          ))}
        </Select>
        {state !== 'approved' && (
          <Select
            label={t('accounting.review.period')}
            className={styles.choice}
            value={period?.id ?? ''}
            onChange={(event) => show({ state, period: event.target.value })}
          >
            <option value="">{t('accounting.review.anyTime')}</option>
            {periods.map((each) => (
              <option key={each.id} value={each.id}>
                {writePeriod(each, locale)}
              </option>
            ))}
          </Select>
        )}
      </div>
      <VehicleYears today={new Date()} />
      <ReviewTable
        key={`${state} ${period?.id}`}
        state={state}
        days={period ?? null}
        home={settings.data?.country ?? null}
        categories={categories.data?.categories ?? []}
        projects={projects.data?.projects ?? []}
      />
    </div>
  )
}

type MissingListsProps = {
  lists: readonly { name: 'categories' | 'projects' | 'settings'; code: string }[]
  loading: boolean
  onRetry: () => void
}

/** What the table lacks for its corrections, and why. Its lines can be read all the same. */
function MissingLists({ lists, loading, onRetry }: MissingListsProps) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  return (
    <Alert kind="danger">
      {lists.map(({ name }) => (
        <p key={name}>{t(`accounting.review.missing.${name}`)}</p>
      ))}
      {[...new Set(lists.map(({ code }) => errorText(code)))].map((words) => (
        <p key={words}>{words}</p>
      ))}
      <Button variant="secondary" loading={loading} onClick={onRetry}>
        {t('accounting.review.retry')}
      </Button>
    </Alert>
  )
}
