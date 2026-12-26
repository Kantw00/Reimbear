import { formatAmount } from '@reimbear/core'
import { type FormEvent, useId, useRef, useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { Alert, Button, Dialog, Select, TextField, useToast } from '../../../components/index.ts'
import { useLocale, useTranslation } from '../../../i18n/index.ts'
import type { OwnExpense } from './items.ts'
import type { Draft } from './load.ts'
import styles from './MyExpenses.module.css'

type GroupDialogProps = {
  chosen: readonly OwnExpense[]
  currency: string
  /** The drafts that can take them, and those of them that came back. */
  drafts: readonly Draft[]
  returned: ReadonlySet<string>
  onClose: () => void
  /** The expenses are in this report. */
  onDone: (reportId: string) => Promise<void>
}

const LONGEST_NAME = 200

/** Where the ticked expenses go: in a new report, or in a draft. */
export function GroupDialog({ chosen, currency, drafts, returned, onClose, onDone }: GroupDialogProps) {
  const { t } = useTranslation()
  const locale = useLocale()
  const toast = useToast()
  const errorText = useErrorText()
  const form = useId()
  const [target, setTarget] = useState('')
  const [name, setName] = useState('')
  const [isBusy, setBusy] = useState(false)
  const [code, setCode] = useState<string | null>(null)
  /** The id of the new report, kept for as long as the same one is asked for: a lost answer makes no second report. */
  const attempt = useRef({ id: '', of: '' })

  const title = name.trim()
  const draft = drafts.find(({ id }) => id === target)
  const sum = chosen.reduce((total, { expense }) => total + (expense.companyAmount ?? 0), 0)
  const ids = chosen.map(({ expense }) => expense.id)

  function newReport() {
    const of = JSON.stringify([title, ids])
    if (attempt.current.of !== of) attempt.current = { id: crypto.randomUUID(), of }
    return api.POST('/api/reports', { body: { id: attempt.current.id, title, expenseIds: ids } })
  }

  async function put(event: FormEvent) {
    event.preventDefault()
    if (isBusy) return
    setBusy(true)
    setCode(null)
    const { error } = await (draft
      ? api.PATCH('/api/reports/{id}', {
          params: { path: { id: draft.id } },
          body: { version: draft.version, add: ids },
        })
      : newReport())
    if (error !== undefined) {
      setCode(codeOf(error))
      setBusy(false)
      return
    }
    const where = draft && returned.has(draft.id) ? 'doneBack' : 'done'
    toast.show({
      kind: 'success',
      title: t(`expenses.home.group.${draft ? 'added' : 'created'}`),
      message: t(`expenses.home.group.${where}`, { name: draft?.title ?? title }),
    })
    await onDone(draft?.id ?? attempt.current.id)
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('expenses.home.group.title')}
      description={t('expenses.home.group.about', {
        what: t('expenses.home.lines.count', { count: chosen.length }),
        amount: formatAmount(sum, currency, locale),
      })}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('expenses.home.group.cancel')}
          </Button>
          <Button type="submit" form={form} loading={isBusy} disabled={!draft && title === ''}>
            {t(`expenses.home.group.${draft ? 'add' : 'create'}`)}
          </Button>
        </>
      }
    >
      <form id={form} className={styles.form} onSubmit={(event) => void put(event)}>
        {code !== null && <Alert kind="danger">{errorText(code)}</Alert>}
        <Select
          label={t('expenses.home.group.report')}
          value={target}
          onChange={(event) => setTarget(event.target.value)}
        >
          <option value="">{t('expenses.home.group.new')}</option>
          {drafts.map((report) => (
            <option key={report.id} value={report.id}>
              {report.title}
            </option>
          ))}
        </Select>
        {!draft && (
          <TextField
            label={t('expenses.home.group.name')}
            hint={t('expenses.home.group.hint')}
            maxLength={LONGEST_NAME}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </form>
    </Dialog>
  )
}
