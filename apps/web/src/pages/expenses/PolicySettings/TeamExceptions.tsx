import type { AnyCountry } from '@reimbear/core'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { EXPENSE_PATHS } from '../../../app/expense-paths.ts'
import { Button, useToast, VisuallyHidden } from '../../../components/index.ts'
import { type Language, useLocale, useTranslation } from '../../../i18n/index.ts'
import { ConfigurePage } from '../configure/ConfigurePage.tsx'
import { TextButton } from '../configure/TextButton.tsx'
import type { AccountingSettings, Category } from '../configure/types.ts'
import { usePermission } from '../configure/usePermission.ts'
import { readPolicy } from '../Policy/policyRoutes.ts'
import { ExceptionDialog } from './ExceptionDialog.tsx'
import { BackLink } from './Parts.tsx'
import { PolicyPaper } from './PolicyPaper.tsx'
import type { Exception, HotelPlace, Policy } from './policyTypes.ts'
import { useAskForSheet } from './sheetStore.ts'
import styles from './TeamExceptions.module.css'
import { perOf, ruleFor, teamRulesOf } from './teamRules.ts'
import { useRuleWords } from './useRuleWords.ts'

/** What counts for a team in place of the policy for everybody. */
export function TeamExceptions() {
  const { t, i18n } = useTranslation()
  const language = i18n.language as Language
  const isAdmin = usePermission('settings.manage')
  useAskForSheet()
  const policy = useApi(() => readPolicy(language), [language])
  const places = useApi(() => api.GET('/api/policy/places', { params: { query: { language } } }), [language])
  const settings = useApi(() => api.GET('/api/accounting-settings'), [])
  const categories = useApi(() => api.GET('/api/categories'), [])
  const [isAdding, setAdding] = useState(false)
  const hasTeams = (policy.data?.teams ?? []).length > 0
  return (
    <ConfigurePage
      title={t('policySettings.teams.title')}
      intro={t('policySettings.teams.intro')}
      action={isAdmin && hasTeams && <Button onClick={() => setAdding(true)}>{t('policySettings.teams.add')}</Button>}
      asked={[policy, places, settings, categories]}
    >
      <BackLink to={EXPENSE_PATHS.rules}>{t('shell.pages.rules')}</BackLink>
      {policy.data && places.data && settings.data && categories.data && (
        <Teams
          policy={policy.data}
          places={places.data.places}
          settings={settings.data}
          categories={categories.data.categories}
          isAdmin={isAdmin}
          isAdding={isAdding}
          onAdding={setAdding}
          onChanged={policy.reload}
        />
      )}
    </ConfigurePage>
  )
}

type TeamsProps = {
  policy: Policy
  places: HotelPlace[]
  settings: AccountingSettings
  categories: Category[]
  isAdmin: boolean
  isAdding: boolean
  onAdding: (isAdding: boolean) => void
  onChanged: () => Promise<void>
}

function Teams({ policy, places, settings, categories, isAdmin, isAdding, onAdding, onChanged }: TeamsProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const toast = useToast()
  const errorText = useErrorText('policy')
  const { currency, distanceUnit } = settings
  const country = settings.country as AnyCountry
  const words = useRuleWords({ policy, categories, context: { currency, country, distanceUnit, locale } })
  const [changedId, setChangedId] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const teams = policy.teams ?? []
  const rules = useMemo(() => teamRulesOf(policy, places), [policy, places])
  const named = teams.filter(({ exceptions }) => exceptions.length > 0)
  const changed = teams.flatMap(({ exceptions }) => exceptions).find(({ id }) => id === changedId)

  async function remove(exception: Exception, team: string) {
    const { id, amount, travelClass } = exception
    setBusyId(id)
    const query = {
      ...(amount !== null && { expectedAmount: amount }),
      ...(travelClass !== null && { expectedClass: travelClass }),
    }
    const { error } = await api.DELETE('/api/policy/exceptions/{id}', { params: { path: { id }, query } })
    await onChanged()
    setBusyId(null)
    // Gone already is what was asked for.
    if (error && codeOf(error) !== 'NOT_FOUND') {
      return toast.show({ kind: 'danger', message: errorText(codeOf(error)) })
    }
    toast.show({
      kind: 'success',
      message: t('policySettings.teams.removed', { rule: words.nameOfRule(exception), team }),
    })
  }

  function close() {
    setChangedId(null)
    onAdding(false)
  }

  return (
    <>
      <PolicyPaper>
        {named.map(({ id: teamId, name, exceptions }) => (
          <section key={teamId} className={styles.next} aria-labelledby={teamId}>
            <div className={styles.head}>
              <h2 id={teamId}>{name}</h2>
              <p>
                {t('policySettings.teams.exceptions', { count: exceptions.length })} {t('policySettings.teams.level')}
              </p>
            </div>
            <table className={styles.table}>
              <caption>
                <VisuallyHidden>{t('policySettings.teams.caption', { team: name })}</VisuallyHidden>
              </caption>
              <thead>
                <tr>
                  <th scope="col">{t('policySettings.teams.rule')}</th>
                  <th scope="col">{t('policySettings.teams.everybody')}</th>
                  <th scope="col" className={styles.teamName}>
                    {t('policySettings.teams.for', { team: name })}
                  </th>
                  <th scope="col">
                    <VisuallyHidden>{t('policySettings.actions')}</VisuallyHidden>
                  </th>
                </tr>
              </thead>
              <tbody>
                {exceptions.map((exception) => {
                  const general = ruleFor(exception, rules)
                  const rule = words.nameOfRule(exception)
                  const per = perOf(exception)
                  return (
                    <tr key={exception.id}>
                      <th scope="row" className={styles.rule}>
                        {rule}
                        {general.isOff && <span className={styles.off}>{t('policySettings.teams.off')}</span>}
                      </th>
                      <td className={styles.everybody}>
                        <Value title={t('policySettings.teams.everybody')} per={per} of={general} words={words} />
                      </td>
                      <td className={styles.team}>
                        <Value
                          title={t('policySettings.teams.for', { team: name })}
                          per={per}
                          of={exception}
                          words={words}
                        />
                      </td>
                      <td className={styles.actions}>
                        {isAdmin && (
                          <>
                            <TextButton
                              aria-label={t('configure.parts.changeOf', { name: rule })}
                              onClick={() => setChangedId(exception.id)}
                            >
                              {t('configure.parts.change')}
                            </TextButton>
                            <TextButton
                              aria-label={t('policySettings.removeOf', { name: rule })}
                              disabled={busyId === exception.id}
                              onClick={() => void remove(exception, name)}
                            >
                              {t('policySettings.remove')}
                            </TextButton>
                          </>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </section>
        ))}
        <p className={styles.rest}>
          {t(
            named.length > 0
              ? 'policySettings.teams.rest'
              : teams.length > 0
                ? 'policySettings.teams.nobody'
                : 'policySettings.teams.noTeam',
          )}
          {teams.length === 0 && isAdmin && (
            <>
              {' '}
              <Link to={EXPENSE_PATHS.people}>{t('policySettings.teams.makeTeam')}</Link>
            </>
          )}
        </p>
      </PolicyPaper>
      {(isAdding || changed) && (
        <ExceptionDialog
          exception={changed ?? null}
          teams={teams}
          rules={rules}
          currency={currency}
          words={words}
          onClose={close}
          onChanged={onChanged}
          onDone={(message) => {
            close()
            toast.show({ kind: 'success', message })
          }}
        />
      )}
    </>
  )
}

type ValueProps = {
  title: string
  per: ReturnType<typeof perOf>
  of: { amount: number | null; travelClass: Exception['travelClass'] }
  words: ReturnType<typeof useRuleWords>
}

/** What a rule says to somebody, under a small heading where the columns have none. */
function Value({ title, per, of: { amount, travelClass }, words }: ValueProps) {
  const { t } = useTranslation()
  const value = amount !== null ? words.amountOf(amount) : travelClass !== null ? words.classOf(travelClass) : null
  return (
    <>
      <span className={styles.who} aria-hidden="true">
        {title}
      </span>
      <span className={styles.value}>
        {value ?? t(`policySettings.${per === null ? 'classes.any' : 'teams.noAmount'}`)}
      </span>
      {per && value !== null && <span className={styles.per}>{t(`policySettings.per.${per}`)}</span>}
    </>
  )
}
