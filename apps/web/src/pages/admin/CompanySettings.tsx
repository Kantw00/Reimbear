import { type AnyCountry, DISTANCE_UNITS, type DistanceUnit, distanceUnitOf, type TimeZone } from '@reimbear/core'
import { type FormEvent, useContext, useState } from 'react'
import { api, currentCompanyId } from '../../api/client.ts'
import { useCompany } from '../../api/company.tsx'
import { zoneOf } from '../../api/companyTime.ts'
import { codeOf, useErrorText } from '../../api/errors.ts'
import { Alert, Button, Select, TextField, useToast } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import { LanguageField } from '../../i18n/LanguageField.tsx'
import { AskCompanyAgain } from '../../i18n/locale.ts'
import { TimeZoneField } from '../../i18n/TimeZoneField.tsx'
import { AdminPage, type Company, Loaded, Restricted } from './AdminPage.tsx'
import styles from './admin.module.css'
import { OldData } from './privacy/OldData.tsx'
import type { CompanyDetails } from './types.ts'
import { useAnswer } from './useAnswer.ts'
import { useFormats } from './useFormats.ts'

const loadCompany = () => api.GET('/api/companies/current')

/** The name of the company, its language, its time zone and its unit of distance, and what it keeps for longer than it has to. */
export function CompanySettings() {
  const { t } = useTranslation()
  return (
    <Restricted needs="settings.manage" title={t('admin.companySettings.title')}>
      {(company) => <SettingsOf current={company} />}
    </Restricted>
  )
}

function SettingsOf({ current }: { current: Company }) {
  const { t } = useTranslation()
  const answer = useAnswer(loadCompany)
  return (
    <AdminPage title={t('admin.companySettings.title')}>
      <Loaded answer={answer}>
        {(company) => (
          <div className={styles.company}>
            <CompanyForm company={company} reload={answer.reload} />
            <Fixed company={company} />
          </div>
        )}
      </Loaded>
      <OldData company={current} />
    </AdminPage>
  )
}

/** What the route of the settings changes. */
type Settings = { locale: CompanyDetails['locale']; timeZone: TimeZone; distanceUnit: DistanceUnit }

/** A server from before companies had a time zone and a unit of their own names the country alone. */
const settingsOf = (company: CompanyDetails): Settings => ({
  locale: company.locale,
  timeZone: zoneOf(company),
  distanceUnit: company.distanceUnit ?? distanceUnitOf(company.country as AnyCountry),
})

/** The name belongs to one route and the settings to another. Each sends what changed, and nothing else. */
function CompanyForm({ company, reload }: { company: CompanyDetails; reload: () => Promise<void> }) {
  const { t } = useTranslation()
  const toast = useToast()
  const errorText = useErrorText()
  const { review } = useCompany()
  const [name, setName] = useState(company.name)
  const before = settingsOf(company)
  const [settings, setSettings] = useState(before)
  const askAgain = useContext(AskCompanyAgain)
  const change = (changed: Partial<Settings>) => setSettings((now) => ({ ...now, ...changed }))
  const isMoving = settings.timeZone !== before.timeZone
  const [busy, setBusy] = useState(false)
  const [nameMissing, setNameMissing] = useState(false)
  const [code, setCode] = useState<string | null>(null)

  async function save(name: string): Promise<string | null> {
    const changed = Object.fromEntries(
      Object.entries(settings).filter(([key, value]) => value !== before[key as keyof Settings]),
    ) as Partial<Settings>
    // A request is for the company that is chosen when it leaves. Both leave now, before another one can be chosen.
    const [renamed, set] = await Promise.all([
      name === company.name ? null : api.PATCH('/api/companies/current', { body: { name } }),
      Object.keys(changed).length === 0 ? null : api.PATCH('/api/companies/current/settings', { body: changed }),
    ])
    // The frame shows the name too, and every page counts its days in the time zone.
    if (renamed && !renamed.error) await review()
    if (set && !set.error && isMoving) await askAgain()
    const error = renamed?.error ?? set?.error
    return error ? codeOf(error) : null
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    const typed = name.trim()
    setCode(null)
    setNameMissing(typed === '')
    if (typed === '') return
    setBusy(true)
    const refusal = await save(typed)
    await reload()
    setBusy(false)
    // Someone who went to another company meanwhile reads which one this is about.
    const elsewhere = currentCompanyId() !== company.id && { title: company.name }
    if (refusal === null) toast.show({ kind: 'success', ...elsewhere, message: t('admin.companySettings.saved') })
    else if (elsewhere) toast.show({ kind: 'danger', ...elsewhere, message: errorText(refusal) })
    setCode(refusal)
  }

  return (
    <form noValidate className={styles.form} onSubmit={(event) => void submit(event)}>
      <TextField
        label={t('admin.companySettings.name')}
        hint={t('admin.companySettings.nameHint')}
        value={name}
        onChange={(event) => setName(event.target.value)}
        error={nameMissing ? t('admin.companySettings.nameMissing') : undefined}
        autoComplete="organization"
      />
      <div>
        <LanguageField
          label={t('admin.companySettings.language')}
          value={settings.locale}
          onChange={(locale) => change({ locale })}
        />
        <p className={styles.fieldHint}>{t('admin.companySettings.languageHint')}</p>
      </div>
      <TimeZoneField
        label={t('admin.companySettings.timeZone')}
        value={settings.timeZone}
        error={code === 'UNKNOWN_TIME_ZONE' ? errorText(code) : undefined}
        onChange={(timeZone) => change({ timeZone })}
      />
      {isMoving && (
        <Alert kind="warning" title={t('admin.companySettings.zoneMoves.title')}>
          {t('admin.companySettings.zoneMoves.text')}
        </Alert>
      )}
      <Select
        label={t('admin.companySettings.unit')}
        hint={t('admin.companySettings.unitHint')}
        value={settings.distanceUnit}
        onChange={({ target }) => change({ distanceUnit: target.value as DistanceUnit })}
      >
        {DISTANCE_UNITS.map((unit) => (
          <option key={unit} value={unit}>
            {t(`admin.companySettings.units.${unit}`)}
          </option>
        ))}
      </Select>
      {code !== null && code !== 'UNKNOWN_TIME_ZONE' && <Alert kind="danger">{errorText(code)}</Alert>}
      <div className={styles.buttons}>
        <Button type="submit" loading={busy}>
          {t('admin.save')}
        </Button>
      </div>
    </form>
  )
}

function Fixed({ company }: { company: CompanyDetails }) {
  const { t } = useTranslation()
  const formats = useFormats()
  return (
    <div className={styles.fixed}>
      <h2 className={styles.sectionTitle}>{t('admin.companySettings.fixed')}</h2>
      <p className={styles.muted}>{t('admin.companySettings.fixedHint')}</p>
      <dl className={styles.facts}>
        <dt>{t('admin.companySettings.country')}</dt>
        <dd>{formats.country(company.country)}</dd>
        <dt>{t('admin.companySettings.currency')}</dt>
        <dd>{formats.currency(company.currency)}</dd>
      </dl>
    </div>
  )
}
