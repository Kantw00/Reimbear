import { formatAmount, type Level } from '@reimbear/core'
import { type FormEvent, useId, useRef, useState } from 'react'
import { useErrorText } from '../../../api/errors.ts'
import { Alert, Badge, Button, Dialog, Select, Switch, TextField, useToast } from '../../../components/index.ts'
import { AmountField } from '../../../expenses/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import type configure from '../../../i18n/locales/en/configure.json'
import { emptiedOf, lacksAccount, lacksVatAccount, notValidIn } from '../configure/accounts.ts'
import listStyles from '../configure/configure.module.css'
import { orNull } from '../configure/format.ts'
import { LevelChoice } from '../configure/LevelChoice.tsx'
import { SureDialog } from '../configure/SureDialog.tsx'
import type { AccountingSettings, Category, SpendingRule } from '../configure/types.ts'
import { OVERTAKEN } from '../Rules/ruleDraft.ts'
import styles from './Categories.module.css'
import { type CategoryFields, fieldsOf, newCategory, saveCategory, saveLimit } from './saveCategory.ts'

type Kind = keyof typeof configure.categories.kinds
const KINDS: readonly Kind[] = [
  ...(['meal', 'hotel', 'train', 'flight', 'taxi', 'public-transport', 'fuel', 'parking', 'toll'] as const),
  ...(['car-rental', 'office', 'phone', 'software', 'training', 'entertainment', 'gift', 'fee', 'other'] as const),
]

type CategoryDialogProps = {
  /** Absent for a new one. */
  category: Category | undefined
  limit: SpendingRule | undefined
  settings: AccountingSettings
  /** An accountant changes nothing else. */
  accountsOnly: boolean
  onClose: () => void
  /** Reads the categories and their limits again. */
  onChanged: () => Promise<void>
}

/** Adds or changes a category with its limit, which the server keeps as a rule of its own. */
export function CategoryDialog({ category, limit, settings, accountsOnly, onClose, onChanged }: CategoryDialogProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const { country, currency, taxMode, vatRegistered } = settings
  /** Of taxes that are kept as printed, nothing is claimed back, so they have no account. */
  const hasRates = taxMode !== 'printed'
  const toast = useToast()
  const errorText = useErrorText()
  const formId = useId()
  const nameField = useRef<HTMLInputElement>(null)
  const limitField = useRef<HTMLInputElement>(null)
  // A second try carries the same ids, so that a lost answer never makes two categories, nor two limits.
  const [id] = useState(() => category?.id ?? crypto.randomUUID())
  const [limitId] = useState(() => crypto.randomUUID())
  /** What the server holds. It moves on when the category was saved and its limit was not. */
  const [saved, setSaved] = useState(category ? fieldsOf(category) : null)
  const [fields, setFields] = useState(saved ?? newCategory(country))
  const [recovery, setRecovery] = useState(String(fields.vatRecoveryPercent))
  const [amount, setAmount] = useState(limit?.amount ?? null)
  const [level, setLevel] = useState<Level>(limit?.level ?? 'warn')
  const [wrong, setWrong] = useState<Wrong>({})
  const [refusal, setRefusal] = useState<{ title?: string; text: string } | null>(null)
  /** Somebody else changed the limit since this was opened. */
  const [isOvertaken, setOvertaken] = useState(false)
  /** What a limit would do that is more likely a slip of the keyboard. */
  const [doubt, setDoubt] = useState<string | null>(null)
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

  const limitWords = (one: { amount: number | null; level: Level } | undefined) =>
    one === undefined || one.amount === null
      ? t('configure.categories.noLimit')
      : `${formatAmount(one.amount, currency, locale)}, ${t(`configure.parts.levels.${one.level}`)}`

  function save(event: FormEvent) {
    event.preventDefault()
    const name = fields.name.trim()
    const isUnread = amount === null && (limitField.current?.value.trim() ?? '') !== ''
    const found: Wrong = {
      ...Object.fromEntries(
        emptiedOf(saved ?? {}, fields).map((field) => [field, t('configure.categories.form.inUse')]),
      ),
      ...(name === '' && { name: t('configure.categories.form.nameMissing') }),
      ...(isUnread && { limit: t('configure.categories.form.limitWrong') }),
      ...(!isShare(recovery) && { recovery: t('configure.categories.form.recoveryWrong') }),
    }
    setWrong(found)
    setRefusal(null)
    setOvertaken(false)
    if (Object.keys(found).length > 0) return
    const isShut = (one: { amount: number | null; level: Level } | undefined) =>
      one?.amount === 0 && one.level === 'block'
    if (!accountsOnly && isShut({ amount, level }) && !isShut(limit)) {
      setDoubt(t('configure.categories.form.limitShut', { name }))
    } else void write()
  }

  async function write() {
    const name = fields.name.trim()
    setDoubt(null)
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
      if (code !== 'NAME_TAKEN') return setRefusal({ text: errorText(code) })
      setWrong({ name: errorText(code) })
      return nameField.current?.focus()
    }
    setSaved(wanted)
    const limitCode = !accountsOnly
      ? await saveLimit({ categoryId: id, newId: limitId }, limit, amount === null ? null : { amount, level })
      : null
    await onChanged()
    setSaving(false)
    if (limitCode !== null && OVERTAKEN.includes(limitCode)) return setOvertaken(true)
    if (limitCode !== null) {
      return setRefusal({ title: t('configure.categories.form.limitNotSaved'), text: errorText(limitCode) })
    }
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
        {isOvertaken && (
          <Alert kind="warning" title={t('configure.categories.form.limitNotSaved')}>
            {t('configure.parts.changedMeanwhile', { now: limitWords(limit), yours: limitWords({ amount, level }) })}
          </Alert>
        )}
        {refusal && (
          <Alert kind="danger" {...(refusal.title && { title: refusal.title })}>
            {refusal.text}
          </Alert>
        )}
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
            <AmountField
              ref={limitField}
              label={t('configure.categories.form.limit')}
              optional
              currency={currency}
              value={amount}
              error={wrong.limit}
              onChange={setAmount}
            />
            <LevelChoice
              name={t('configure.categories.form.level')}
              levels={['warn', 'block']}
              level={level}
              onChange={setLevel}
            />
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
      {doubt !== null && <SureDialog text={doubt} onConfirm={() => void write()} onClose={() => setDoubt(null)} />}
    </Dialog>
  )
}

type Wrong = Partial<Record<'name' | 'limit' | 'recovery' | 'account' | 'accountName', string>>

/** A share of the VAT in percent, as the server takes it. */
function isShare(text: string): boolean {
  return /^\d{1,3}$/.test(text.trim()) && Number(text) <= 100
}
