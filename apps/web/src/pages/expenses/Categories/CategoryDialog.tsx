import { type FormEvent, useId, useRef, useState } from 'react'
import { useErrorText } from '../../../api/errors.ts'
import { Alert, Badge, Button, Dialog, Select, Switch, TextField, useToast } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import type configure from '../../../i18n/locales/en/configure.json'
import { emptiedOf, lacksAccount, lacksVatAccount, notValidIn } from '../configure/accounts.ts'
import listStyles from '../configure/configure.module.css'
import { orNull } from '../configure/format.ts'
import type { AccountingSettings, Category } from '../configure/types.ts'
import styles from './Categories.module.css'
import { type CategoryFields, fieldsOf, newCategory, saveCategory } from './saveCategory.ts'

type Kind = keyof typeof configure.categories.kinds
const KINDS: readonly Kind[] = [
  ...(['meal', 'hotel', 'train', 'flight', 'taxi', 'public-transport', 'fuel', 'parking', 'toll'] as const),
  ...(['car-rental', 'office', 'phone', 'software', 'training', 'entertainment', 'gift', 'fee', 'other'] as const),
]

type CategoryDialogProps = {
  /** Absent for a new one. */
  category: Category | undefined
  settings: AccountingSettings
  /** An accountant changes nothing else. */
  accountsOnly: boolean
  onClose: () => void
  /** Reads the categories again. */
  onChanged: () => Promise<void>
}

/** Adds or changes a category. Its limits are on the sheet of the policy. */
export function CategoryDialog({ category, settings, accountsOnly, onClose, onChanged }: CategoryDialogProps) {
  const { t } = useTranslation()
  const { country, taxMode, vatRegistered } = settings
  /** Of taxes that are kept as printed, nothing is claimed back, so they have no account. */
  const hasRates = taxMode !== 'printed'
  const toast = useToast()
  const errorText = useErrorText()
  const formId = useId()
  const nameField = useRef<HTMLInputElement>(null)
  // A second try carries the same id, so that a lost answer never makes two categories.
  const [id] = useState(() => category?.id ?? crypto.randomUUID())
  /** What the server holds. */
  const [saved] = useState(category ? fieldsOf(category) : null)
  const [fields, setFields] = useState(saved ?? newCategory(country))
  const [recovery, setRecovery] = useState(String(fields.vatRecoveryPercent))
  const [wrong, setWrong] = useState<Wrong>({})
  const [refusal, setRefusal] = useState<string | null>(null)
  const [isSaving, setSaving] = useState(false)

  // A category without any account says so in the list, and can be saved so.
  const lacksVat =
    hasRates &&
    !lacksAccount(fields) &&
    lacksVatAccount(fields, isShare(recovery) ? Number(recovery) : 0, vatRegistered)
  const invalid = notValidIn(country, [fields.account, fields.vatAccount])

  const change = (part: Partial<CategoryFields>) => setFields({ ...fields, ...part })
  const text = (key: 'account' | 'accountName' | 'vatAccount' | 'vatAccountName') => ({
    label: t(`configure.categories.form.${key}`),
    value: fields[key] ?? '',
    error: key === 'account' || key === 'accountName' ? wrong[key] : undefined,
    onChange: (event: { target: { value: string } }) => change({ [key]: event.target.value }),
  })

  function save(event: FormEvent) {
    event.preventDefault()
    const name = fields.name.trim()
    const found: Wrong = {
      ...Object.fromEntries(
        emptiedOf(saved ?? {}, fields).map((field) => [field, t('configure.categories.form.inUse')]),
      ),
      ...(name === '' && { name: t('configure.categories.form.nameMissing') }),
      ...(!isShare(recovery) && { recovery: t('configure.categories.form.recoveryWrong') }),
    }
    setWrong(found)
    setRefusal(null)
    if (Object.keys(found).length > 0) return
    void write()
  }

  async function write() {
    const name = fields.name.trim()
    setSaving(true)
    const wanted: CategoryFields = {
      ...fields,
      name,
      account: orNull(fields.account ?? ''),
      accountName: orNull(fields.accountName ?? ''),
      vatAccount: orNull(fields.vatAccount ?? ''),
      vatAccountName: orNull(fields.vatAccountName ?? ''),
      vatRecoveryPercent: Number(recovery),
    }
    const code = await saveCategory(id, saved, wanted, country)
    if (code !== null) {
      setSaving(false)
      if (code !== 'NAME_TAKEN') return setRefusal(errorText(code))
      setWrong({ name: errorText(code) })
      return nameField.current?.focus()
    }
    await onChanged()
    onClose()
    toast.show({ kind: 'success', message: t('configure.categories.saved', { name }) })
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={category ? t('configure.parts.changeOf', { name: category.name }) : t('configure.categories.add')}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('configure.parts.cancel')}
          </Button>
          <Button type="submit" form={formId} loading={isSaving}>
            {t('configure.parts.save')}
          </Button>
        </>
      }
    >
      <form id={formId} className={listStyles.form} onSubmit={save} noValidate>
        {refusal && <Alert kind="danger">{refusal}</Alert>}
        {!accountsOnly && (
          <>
            <TextField
              ref={nameField}
              label={t('configure.categories.form.name')}
              maxLength={100}
              value={fields.name}
              error={wrong.name}
              onChange={(event) => change({ name: event.target.value })}
            />
            <Select
              label={t('configure.categories.form.kind')}
              hint={t('configure.categories.form.kindHint')}
              value={fields.kind ?? ''}
              onChange={(event) => change({ kind: KINDS.find((kind) => kind === event.target.value) ?? null })}
            >
              <option value="">{t('configure.categories.form.kindNone')}</option>
              {KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {t(`configure.categories.kinds.${kind}`)}
                </option>
              ))}
            </Select>
            <Switch
              label={t('configure.categories.form.attendees')}
              hint={t('configure.categories.form.attendeesHint')}
              checked={fields.needsAttendees}
              onChange={(event) => change({ needsAttendees: event.target.checked })}
            />
          </>
        )}
        <fieldset className={styles.accounts}>
          <legend>{t('configure.categories.form.accounts')}</legend>
          <p className={listStyles.muted}>{t('configure.categories.form.accountsText')}</p>
          <div className={listStyles.pair}>
            <TextField {...text('account')} optional maxLength={50} />
            <TextField {...text('accountName')} optional maxLength={100} />
            {hasRates && (
              <>
                <TextField {...text('vatAccount')} optional maxLength={50} />
                <TextField {...text('vatAccountName')} optional maxLength={100} />
              </>
            )}
          </div>
          {hasRates && (
            <TextField
              label={t('configure.categories.form.recovery')}
              inputMode="numeric"
              value={recovery}
              error={wrong.recovery}
              onChange={(event) => setRecovery(event.target.value)}
            />
          )}
          {lacksVat && (
            <p className={listStyles.warning}>
              <Badge tone="warning">{t('configure.accounting.accounts.vatMissing')}</Badge>
              <span>{t('configure.categories.form.vatMissing')}</span>
            </p>
          )}
          {invalid.length > 0 && (
            <p className={listStyles.warning}>
              <Badge tone="warning">{t('configure.accounting.accounts.french')}</Badge>
              <span>{t('configure.accounting.accounts.frenchText', { accounts: invalid.join(', ') })}</span>
            </p>
          )}
        </fieldset>
      </form>
    </Dialog>
  )
}

type Wrong = Partial<Record<'name' | 'recovery' | 'account' | 'accountName', string>>

/** A share of the VAT in percent, as the server takes it. */
function isShare(text: string): boolean {
  return /^\d{1,3}$/.test(text.trim()) && Number(text) <= 100
}
