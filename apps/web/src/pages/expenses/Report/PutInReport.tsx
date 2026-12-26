import { type FormEvent, useId, useState } from 'react'
import { api } from '../../../api/client.ts'
import { codeOf, useErrorText } from '../../../api/errors.ts'
import { useApi } from '../../../api/useApi.ts'
import { Alert, Button, Dialog, Select, Spinner, TextField } from '../../../components/index.ts'
import { useTranslation } from '../../../i18n/index.ts'
import styles from './Report.module.css'

type PutInReportProps = {
  expenseId: string
  onClose: () => void
  /** The expense is in this report now, and no longer on its own. */
  onDone: (reportId: string) => void
}

/** Puts an expense that came back in one of the drafts of its owner, or in a new report. */
export function PutInReport({ expenseId, onClose, onDone }: PutInReportProps) {
  const { t } = useTranslation()
  const errorText = useErrorText('oneExpense', 'readAgain')
  const form = useId()
  // The same id for each attempt, so that an answer that was lost does not make two reports.
  const [newId] = useState(() => crypto.randomUUID())
  const [chosen, setChosen] = useState('')
  const [title, setTitle] = useState('')
  const [refused, setRefused] = useState<string | null>(null)
  const [isSaving, setSaving] = useState(false)
  const { data, code, reload } = useApi(
    () => api.GET('/api/reports', { params: { query: { state: 'draft', limit: 100 } } }),
    [],
  )
  const drafts = data?.reports.filter(({ single }) => !single) ?? []

  async function save(event: FormEvent) {
    event.preventDefault()
    if (isSaving) return
    setSaving(true)
    const draft = drafts.find(({ id }) => id === chosen)
    const { error } = draft
      ? await api.PATCH('/api/reports/{id}', {
          params: { path: { id: draft.id } },
          body: { version: draft.version, add: [expenseId] },
        })
      : await api.POST('/api/reports', { body: { id: newId, title: title.trim(), expenseIds: [expenseId] } })
    if (!error) return onDone(draft?.id ?? newId)
    setRefused(codeOf(error))
    await reload()
    setSaving(false)
  }

  const problem = refused ?? code
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('reports.dialogs.putIn.title')}
      description={t('reports.dialogs.putIn.text')}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('reports.actions.cancel')}
          </Button>
          <Button
            type="submit"
            form={form}
            loading={isSaving}
            disabled={data === null || (chosen === '' && title.trim() === '')}
          >
            {t('reports.actions.putIn')}
          </Button>
        </>
      }
    >
      {problem !== null && <Alert kind="danger">{errorText(problem)}</Alert>}
      {data === null && code === null && <Spinner />}
      {data !== null && (
        <form id={form} className={styles.form} onSubmit={(event) => void save(event)}>
          {drafts.length > 0 && (
            <Select
              label={t('reports.dialogs.putIn.which')}
              value={chosen}
              onChange={(event) => setChosen(event.target.value)}
            >
              <option value="">{t('reports.dialogs.putIn.new')}</option>
              {drafts.map(({ id, title }) => (
                <option key={id} value={id}>
                  {title}
                </option>
              ))}
            </Select>
          )}
          {chosen === '' && (
            <TextField
              label={t('reports.dialogs.name.field')}
              hint={t('reports.dialogs.name.hint')}
              maxLength={200}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          )}
        </form>
      )}
    </Dialog>
  )
}
