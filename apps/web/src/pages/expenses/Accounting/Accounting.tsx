import { isCountry } from '@reimbear/core'
import { useState } from 'react'
import { api } from '../../../api/client.ts'
import { companyDay } from '../../../api/companyTime.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { Alert, TextField, useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import { ConfigurePage, Section } from '../configure/ConfigurePage.tsx'
import { SaveBar } from '../configure/SaveBar.tsx'
import type { AccountingSettings, Category } from '../configure/types.ts'
import { usePermission } from '../configure/usePermission.ts'
import styles from './Accounting.module.css'
import { CategoryAccounts } from './CategoryAccounts.tsx'
import {
  changesIn,
  draftOf,
  type Edits,
  invalidIn,
  isAnyWrong,
  missingIn,
  NEEDED,
  NO_EDITS,
  NOTHING_WRONG,
  wrongIn,
} from './draft.ts'
import { ExportFile } from './ExportFile.tsx'
import { TaxMode } from './TaxMode.tsx'
import { VatRates } from './VatRates.tsx'

/** The accounts, the VAT and the format of the exports. */
export function Accounting() {
  const { t } = useTranslation()
  const isAccountant = usePermission('report.review')
  const settings = useApi(() => api.GET('/api/accounting-settings'), [])
  const categories = useApi(() => api.GET('/api/categories'), [])
  return (
    <ConfigurePage
      title={t('shell.pages.accounting')}
      intro={t(isAccountant ? 'configure.accounting.intro' : 'configure.accounting.introReadOnly')}
      asked={[settings, categories]}
    >
      {settings.data && categories.data && (
        <Content
          settings={settings.data}
          categories={categories.data.categories}
          isAccountant={isAccountant}
          onChanged={async () => {
            await Promise.all([settings.reload(), categories.reload()])
          }}
        />
      )}
    </ConfigurePage>
  )
}

type ContentProps = {
  settings: AccountingSettings
  categories: Category[]
  /** An administrator who is no accountant reads the page. */
  isAccountant: boolean
  /** Reads the settings and the categories again. */
  onChanged: () => Promise<void>
}

type Refused = { what: string; code: string }

function Content({ settings, categories, isAccountant, onChanged }: ContentProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const errorText = useErrorText()
  const day = companyDay(settings)
  const vatRates = useApi(() => api.GET('/api/vat-rates', { params: { query: { day } } }), [day])
  const [edits, setEdits] = useState<Edits>(NO_EDITS)
  const [isAsked, setAsked] = useState(false)
  const [isSaving, setSaving] = useState(false)
  const [refused, setRefused] = useState<Refused[]>([])

  const saved = draftOf(settings, categories, NO_EDITS)
  const draft = draftOf(settings, categories, edits)
  const changes = changesIn(draft, settings, categories)
  const allWrong = wrongIn(draft, saved)
  const wrong = isAsked ? allWrong : NOTHING_WRONG
  const isChanged = changes.settings !== null || changes.categories.length > 0 || isAnyWrong(allWrong)
  const missing = missingIn(draft)
  const invalid = invalidIn(draft, settings.country)
  const savedMissing = missingIn(saved)
  const readOnly = !isAccountant
  const { asPrinted } = draft
  const usualRate = vatRates.data?.country?.standard ?? vatRates.data?.own[0]?.rate

  function settle() {
    setEdits(NO_EDITS)
    setAsked(false)
    setRefused([])
  }

  async function save() {
    setAsked(true)
    setRefused([])
    if (isAnyWrong(allWrong)) return
    setSaving(true)
    const found: Refused[] = []
    if (changes.settings) {
      const { error } = await api.PATCH('/api/accounting-settings', { body: changes.settings })
      if (error) found.push({ what: t('configure.accounting.settings'), code: codeOf(error) })
    }
    for (const { id, name, body } of changes.categories) {
      const { error } = await api.PATCH('/api/categories/{id}', { params: { path: { id } }, body })
      if (error) found.push({ what: name, code: codeOf(error) })
    }
    await onChanged()
    setSaving(false)
    if (found.length > 0) return setRefused(found)
    settle()
    toast.show({ kind: 'success', message: t(savedMessage(missing, invalid.length > 0)) })
  }

  return (
    <>
      {isAccountant && savedMissing.needed.length > 0 && (
        <Alert kind="warning" title={t('configure.accounting.nothingYet.title')}>
          {t('configure.accounting.nothingYet.text')}
        </Alert>
      )}
      {missing.withoutAccount.length > 0 && (
        <Alert
          title={t('configure.accounting.missing', {
            count: missing.withoutAccount.length,
            total: draft.rows.length,
          })}
        >
          {t('configure.accounting.missingText')}
        </Alert>
      )}
      {/* In a country with rules, the taxes go by its rates, and there is nothing to decide. */}
      {(!isCountry(settings.country) || asPrinted) && <TaxMode mode={settings.taxMode} onChanged={onChanged} />}
      <CategoryAccounts
        draft={draft}
        missing={missing.withoutVatAccount}
        invalid={invalid}
        archivedLacks={[...savedMissing.withoutAccount, ...savedMissing.withoutVatAccount].some((row) => row.archived)}
        wrong={wrong}
        readOnly={readOnly}
        onRow={(ids, part) =>
          setEdits((now) => ({
            ...now,
            rows: { ...now.rows, ...Object.fromEntries(ids.map((id) => [id, { ...now.rows[id], ...part }])) },
          }))
        }
        onVatName={(account, name) => setEdits((now) => ({ ...now, vatNames: { ...now.vatNames, [account]: name } }))}
        onRegistered={(vatRegistered) => setEdits((now) => ({ ...now, vatRegistered }))}
      />
      {!asPrinted && <VatRates asked={vatRates} country={settings.country} readOnly={readOnly} />}
      <Section
        id="journal"
        title={t('configure.accounting.journal.title')}
        text={t('configure.accounting.journal.text')}
      >
        <div className={styles.fields}>
          {NEEDED.map((name) => (
            <TextField
              key={name}
              label={t(`configure.accounting.journal.${name}`)}
              hint={isAccountant && saved.texts[name] === '' ? t('configure.accounting.journal.needed') : undefined}
              error={wrong.cleared.includes(name) ? t('configure.accounting.journal.empty') : undefined}
              maxLength={name === 'employeesAccount' || name === 'journal' ? 50 : 100}
              disabled={readOnly}
              value={draft.texts[name]}
              onChange={(event) => {
                const { value } = event.target
                setEdits((now) => ({ ...now, texts: { ...now.texts, [name]: value } }))
              }}
            />
          ))}
        </div>
      </Section>
      <ExportFile
        draft={draft}
        country={settings.country}
        currency={settings.currency}
        vatRate={asPrinted ? null : (usualRate ?? (isCountry(settings.country) ? 0 : null))}
        today={day}
        isSirenWrong={wrong.siren}
        readOnly={readOnly}
        onFormat={(format) => setEdits((now) => ({ ...now, format }))}
        onSiren={(siren) => setEdits((now) => ({ ...now, texts: { ...now.texts, siren } }))}
      />
      {refused.length > 0 && (
        <Alert kind="danger" title={t('configure.accounting.refused')}>
          {refused.map(({ what, code }) => (
            <p key={what}>{t('configure.accounting.refusedOne', { what, why: errorText(code) })}</p>
          ))}
        </Alert>
      )}
      {isAccountant && isChanged && (
        <SaveBar
          message={t(isAnyWrong(wrong) ? 'configure.parts.notSaved' : 'configure.parts.unsaved')}
          saveLabel={t('configure.accounting.save')}
          saving={isSaving}
          onSave={() => void save()}
          onDiscard={settle}
        />
      )}
    </>
  )
}

/** What the next export or review will meet, said when the settings are saved without it. */
function savedMessage(
  { needed, withoutAccount, withoutVatAccount }: ReturnType<typeof missingIn>,
  hasInvalid: boolean,
) {
  if (needed.length > 0) return 'configure.accounting.savedNoExport'
  if (withoutAccount.length > 0 || withoutVatAccount.length > 0 || hasInvalid)
    return 'configure.accounting.savedNoReview'
  return 'configure.accounting.savedAll'
}
