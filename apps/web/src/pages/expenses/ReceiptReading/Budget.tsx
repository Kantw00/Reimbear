import { formatNumber } from '@reimbear/core'
import { useState } from 'react'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { Alert, Button, TextField, useToast } from '../../../components/index.ts'
import { budgetShares } from '../../../expenses/reading/budgetShares.ts'
import { type Budget as Limits, type ReadingStatus, saveBudget } from '../../../expenses/reading/readingRoutes.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import { dollarsIn, whatFor } from './price.ts'
import styles from './ReceiptReading.module.css'

type BudgetProps = { status: ReadingStatus; provider: string; onSaved: () => Promise<void> }
type Name = keyof Limits

const NAMES = ['dailyPerPerson', 'monthlyTokenLimit'] as const satisfies Name[]
/** Digits, in groups of three or not, as each of the four languages writes them. */
const WHOLE = /^(?:\d+|\d{1,3}(?:[\s.,'’]\d{3})+)$/

/** The number that was typed, or null when it is not a limit. */
function limitOf(text: string): number | null {
  if (!WHOLE.test(text.trim())) return null
  const limit = Number(text.replace(/\D/g, ''))
  return limit >= 1 && Number.isSafeInteger(limit) ? limit : null
}

/** How much is read at most, for a person in a day and for the company in a month. */
export function Budget({ status, provider, onSaved }: BudgetProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const errorText = useErrorText()
  const toast = useToast()
  /** What was typed. A field that nobody touched shows what the server has. */
  const [typed, setTyped] = useState<Partial<Record<Name, string>>>({})
  const [isAsked, setAsked] = useState(false)
  const [isSaving, setSaving] = useState(false)
  const [code, setCode] = useState<string | null>(null)

  const write = (value: number) => formatNumber(value, locale)
  const textOf = (name: Name) => typed[name] ?? write(status[name] ?? 0)
  const changed = NAMES.filter((name) => typed[name] !== undefined && limitOf(typed[name]) !== status[name])
  const problem = (name: Name) =>
    isAsked && typed[name] !== undefined && limitOf(typed[name]) === null
      ? t('configure.reading.budget.problem')
      : undefined
  const reach = whatFor(limitOf(textOf('monthlyTokenLimit')) ?? status.monthlyTokenLimit ?? 0)

  async function save() {
    setAsked(true)
    const limits = changed.map((name) => [name, limitOf(typed[name] ?? '')] as const)
    if (limits.some(([, limit]) => limit === null)) return
    setSaving(true)
    const { error } = await saveBudget(Object.fromEntries(limits) as Partial<Limits>)
    if (error === undefined) {
      await onSaved()
      setTyped({})
      setAsked(false)
      toast.show({
        kind: 'success',
        title: t('configure.reading.budget.saved'),
        message: t('configure.reading.budget.savedText'),
      })
    }
    setCode(error === undefined ? null : codeOf(error))
    setSaving(false)
  }

  const field = (name: Name, label: string, hint?: string) => (
    <TextField
      label={label}
      hint={hint}
      inputMode="numeric"
      autoComplete="off"
      value={textOf(name)}
      onChange={({ target }) => setTyped((now) => ({ ...now, [name]: target.value }))}
      error={problem(name)}
    />
  )
  return (
    <section className={styles.section} aria-labelledby="reading-budget">
      <h2 id="reading-budget">{t('configure.reading.budget.title')}</h2>
      <p className={styles.quiet}>{t('configure.reading.budget.text', budgetShares(locale))}</p>
      <form
        className={styles.form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <div className={styles.limits}>
          {field('dailyPerPerson', t('configure.reading.budget.day'))}
          {field(
            'monthlyTokenLimit',
            t('configure.reading.budget.month'),
            t('configure.reading.budget.monthHint', {
              provider,
              receipts: write(reach.receipts),
              price: dollarsIn(locale, reach.dollars),
            }),
          )}
        </div>
        {code !== null && <Alert kind="danger">{errorText(code)}</Alert>}
        <div className={styles.actions}>
          <Button type="submit" variant="secondary" loading={isSaving} disabled={changed.length === 0}>
            {t('configure.reading.budget.save')}
          </Button>
        </div>
      </form>
    </section>
  )
}
