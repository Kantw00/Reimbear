import { type FormEvent, useState } from 'react'
import { api, currentCompanyId } from '../../api/client.ts'
import { useCompany } from '../../api/company.tsx'
import { codeOf, useErrorText } from '../../api/errors.ts'
import { Alert, Button, TextField, useToast } from '../../components/index.ts'
import { useTranslation } from '../../i18n/index.ts'
import { LanguageField } from '../../i18n/LanguageField.tsx'
import { AdminPage, type Company, Loaded, Restricted } from './AdminPage.tsx'
import styles from './admin.module.css'
import { OldData } from './privacy/OldData.tsx'
import type { CompanyDetails } from './types.ts'
import { useAnswer } from './useAnswer.ts'
import { useFormats } from './useFormats.ts'

const loadCompany = () => api.GET('/api/companies/current')

/** The name and the language of the company, and what it keeps for longer than it has to. */
export function CompanySettings() {
  const { t } = useTranslation()
  return (
    <Restricted needs="settings.manage" title={t('admin.companySettings.title')}>
      {(company) => <Settings current={company} />}
    </Restricted>
  )
}

function Settings({ current }: { current: Company }) {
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

/** The name belongs to one route and the language to another. Each is sent when it changed. */
function CompanyForm({ company, reload }: { company: CompanyDetails; reload: () => Promise<void> }) {
  const { t } = useTranslation()
  const toast = useToast()
  const errorText = useErrorText()
  const { review } = useCompany()
  const [name, setName] = useState(company.name)
  const [locale, setLocale] = useState(company.locale)
  const [busy, setBusy] = useState(false)
  const [nameMissing, setNameMissing] = useState(false)
  const [code, setCode] = useState<string | null>(null)

  async function save(changed: { name: string; locale: CompanyDetails['locale'] }): Promise<string | null> {
    const { name, locale } = changed
    // A request is for the company that is chosen when it leaves. Both leave now, before another one can be chosen.
    const [renamed, translated] = await Promise.all([
      name === company.name ? null : api.PATCH('/api/companies/current', { body: { name } }),
      locale === company.locale ? null : api.PATCH('/api/companies/current/settings', { body: { locale } }),
    ])
    // The frame shows the name too.
    if (renamed && !renamed.error) await review()
    const error = renamed?.error ?? translated?.error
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
    const refusal = await save({ name: typed, locale })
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
        <LanguageField label={t('admin.companySettings.language')} value={locale} onChange={setLocale} />
        <p className={styles.fieldHint}>{t('admin.companySettings.languageHint')}</p>
      </div>
      {code !== null && <Alert kind="danger">{errorText(code)}</Alert>}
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
