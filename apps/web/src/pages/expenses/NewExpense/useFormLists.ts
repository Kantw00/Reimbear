import { latestDay } from '@reimbear/core'
import { useMemo } from 'react'
import { api } from '../../../api/client.ts'
import { companyDay } from '../../../api/companyTime.ts'
import { useApi } from '../../../api/useApi.ts'
import { useLocale } from '../../../i18n/index.ts'
import { countingPeople, EVERY_FACT, factsOfPolicy } from './policyUse.ts'
import { draftReports } from './reportRoutes.ts'

/** What the form offers to choose from, and the rules that it tells before anything is typed. */
export function useFormLists() {
  const locale = useLocale()
  const settings = useApi(() => api.GET('/api/accounting-settings'), [])
  const categories = useApi(() => api.GET('/api/categories'), [])
  const projects = useApi(() => api.GET('/api/projects'), [])
  // The form works without these.
  const rules = useApi(() => api.GET('/api/rules'), [])
  const policy = useApi(() => api.GET('/api/policy'), [])
  const reports = useApi(draftReports, [])
  const recent = useApi(() => api.GET('/api/expenses', { params: { query: { limit: 20 } } }), [])

  const needed = [settings, categories, projects]
  // A category chosen before the answer would not ask who was there, and the table would be counted without the person.
  // When it fails, the form opens without it.
  const isPolicyAwaited = policy.data === null && policy.code === null
  const lists = useMemo(() => {
    if (!settings.data || !categories.data || !projects.data || isPolicyAwaited) return null
    const { country, currency, taxMode } = settings.data
    const found = categories.data.categories.toSorted((a, b) => a.position - b.position)
    const countsPeople = countingPeople(policy.data, found)
    return {
      home: country,
      taxMode,
      companyCurrency: currency,
      locale,
      /** Where the company is. It decides which VAT rates a form without a date offers. */
      today: companyDay(settings.data),
      latestDay: latestDay(new Date()),
      categories: found,
      asksWho: new Set([...found.filter(({ needsAttendees }) => needsAttendees).map(({ id }) => id), ...countsPeople]),
      countsPeople,
      projects: projects.data.projects,
    }
  }, [settings.data, categories.data, projects.data, policy.data, isPolicyAwaited, locale])

  const isPolicyAsked = policy.data === null && policy.loading
  const facts = useMemo(() => {
    if (policy.data !== null) return factsOfPolicy(policy.data)
    return isPolicyAsked ? null : EVERY_FACT
  }, [policy.data, isPolicyAsked])

  return {
    lists,
    code: needed.find(({ code }) => code !== null)?.code ?? null,
    reload: async () => void (await Promise.all(needed.map(({ reload }) => reload()))),
    receiptRule: rules.data?.rules.find(({ kind }) => kind === 'receipt-required') ?? null,
    areRulesKnown: rules.data !== null,
    hasPolicy: policy.data?.isSet ?? false,
    /**
     * The facts that a rule of the policy goes by, which a reading fills in: all of them where the policy could not be
     * read, and null while that is not known.
     */
    facts,
    /** Who reads the reason for an expense, by name. */
    manager: policy.data?.ask?.manager ?? null,
    reports: reports.data?.reports.filter(({ single }) => !single) ?? [],
    reportsCode: reports.code,
    recent: recent.data?.expenses ?? [],
  }
}

export type FormLists = ReturnType<typeof useFormLists>
export type Lists = NonNullable<FormLists['lists']>
